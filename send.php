<?php
/**
 * send.php — استقبال طلبات نموذج «دراسة جدوى مشروع صناعي» وإرسالها إلى البريد.
 *
 * طريقة العمل:
 *  1) يتحقق من الطلب (POST فقط) ومن الحقول ومن حقل المصيدة (spam).
 *  2) يطلب رمز تحقق OTP لقناة يختارها العميل (واتساب أو بريد إلكتروني)
 *     ويحفظ بيانات الطلب مؤقتًا في جلسة السيرفر.
 *  3) بعد إدخال الرمز الصحيح فقط، يُرسَل الطلب النهائي عبر SMTP
 *     مباشرة باستخدام fsockopen (بدون أي مكتبة خارجية).
 *  4) إذا لم تتوفر بيانات SMTP أو فشل الاتصال، يستخدم الدالة mail() كخطة بديلة.
 *  5) يُرجع JSON بالشكل: { "success": true|false, "message": "..." }
 *
 * ملاحظة: لا تضع كلمة مرور البريد في index.html أو في أي ملف JavaScript.
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store, max-age=0');

/* ============================================================
   إعدادات البريد — عدّل هذه القيم فقط
   ============================================================ */
$SMTP_HOST   = 'mail.sas-consultations.sa';      // خادم البريد
$SMTP_PORT   = 465;                              // 465 مع SSL أو 587 مع TLS
$SMTP_SECURE = 'ssl';                            // 'ssl' أو 'tls'
$SMTP_USER   = 'info@sas-consultations.sa';      // اسم المستخدم
$SMTP_PASS   = 'PUT_SMTP_PASSWORD_HERE';         // كلمة المرور (اتركها كما هي لتجاوز SMTP واستخدام mail)

$MAIL_TO     = 'info@sas-consultations.sa';      // بريد الاستلام
$MAIL_FROM   = 'info@sas-consultations.sa';      // بريد الإرسال (يفضل نفس الحساب)
$MAIL_NAME   = 'موقع ساس للاستشارات';            // اسم المُرسل الظاهر

/* ============================================================
   إعدادات رمز التحقق OTP — عدّل هذه القيم فقط
   ============================================================ */
$OTP_CODE_LENGTH     = 6;      // طول رمز التحقق (أرقام)
$OTP_EXPIRY_SECONDS  = 300;    // مدة صلاحية الرمز بالثواني (5 دقائق)
$OTP_RESEND_COOLDOWN = 60;     // أقل مدة بين طلبَي رمز متتاليين (ثوانٍ)
$OTP_MAX_ATTEMPTS    = 5;      // أقصى عدد محاولات تحقق لكل رمز
$OTP_MAX_REQUESTS    = 5;      // أقصى عدد رموز تُصدَر للجلسة في الساعة
$OTP_REQUEST_WINDOW  = 3600;   // نافذة حد طلبات الرموز بالثواني

/* ============================================================
   إعدادات إرسال OTP عبر واتساب — تُملأ من مزوّد الخدمة لاحقًا
   ملاحظة: تُحفظ هذه القيم في السيرفر فقط، ولا تُوضع أبدًا في
   index.html أو أي ملف JavaScript. اتركها على PUT_..._HERE
   حتى يُوفَّر حساب المزوّد، فستعمل قناة البريد الإلكتروني فقط.
   ============================================================ */
$WHATSAPP_PROVIDER = 'PUT_WHATSAPP_PROVIDER_HERE'; // اسم المزوّد (للعلم فقط)
$WHATSAPP_API_URL  = 'PUT_WHATSAPP_API_URL_HERE';  // رابط API لدى المزوّد
$WHATSAPP_API_KEY  = 'PUT_WHATSAPP_API_KEY_HERE';  // مفتاح API
$WHATSAPP_SENDER   = 'PUT_WHATSAPP_SENDER_HERE';   // رقم/معرّف المُرسِل (قالب OTP)

$MIN_SECONDS = 20;                               // أقل مدة بين طلبين نهائيين متتاليين

/* ============================================================
   دوال مساعدة
   ============================================================ */
function sas_respond(bool $success, string $message, int $code = 200, ?array $extra = null): void
{
    http_response_code($code);
    $payload = ['success' => $success, 'message' => $message];
    if (is_array($extra)) {
        $payload = array_merge($payload, $extra);
    }
    echo json_encode(
        $payload,
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    );
    exit;
}

function sas_cut(string $value, int $limit): string
{
    return function_exists('mb_substr')
        ? mb_substr($value, 0, $limit, 'UTF-8')
        : substr($value, 0, $limit);
}

/** حقل سطر واحد: إزالة الوسوم والأسطر الجديدة والمسافات الزائدة */
function sas_line(string $key, int $limit = 160): string
{
    $value = isset($_POST[$key]) && is_string($_POST[$key]) ? $_POST[$key] : '';
    $value = strip_tags($value);
    $value = str_replace(["\r", "\n", "\0"], ' ', $value);
    $value = preg_replace('/\s+/u', ' ', $value) ?? '';
    return sas_cut(trim($value), $limit);
}

/** حقل نصي متعدد الأسطر */
function sas_text(string $key, int $limit = 1500): string
{
    $value = isset($_POST[$key]) && is_string($_POST[$key]) ? $_POST[$key] : '';
    $value = strip_tags($value);
    $value = str_replace(["\r\n", "\r"], "\n", $value);
    $value = trim($value);
    return sas_cut($value, $limit);
}

function sas_mime_header(string $value): string
{
    return '=?UTF-8?B?' . base64_encode($value) . '?=';
}

/** هل قيمة إعداد مضبوطة فعليًا (وليست قيمة مؤقتة PUT_..._HERE)؟ */
function sas_is_configured(string $value): bool
{
    $value = trim($value);
    return $value !== '' && strpos($value, 'PUT_') !== 0;
}

/**
 * إرسال رسالة نصية: SMTP عند ضبط كلمة المرور، وإلا mail() كاحتياطي.
 * تُستخدم لرسالة الطلب النهائي ولرسالة رمز التحقق على حدٍ سواء.
 */
function sas_send_message(string $to, string $subject, string $text): bool
{
    global $SMTP_HOST, $SMTP_PORT, $SMTP_SECURE, $SMTP_USER, $SMTP_PASS;
    global $MAIL_FROM, $MAIL_NAME;

    if (isset($SMTP_PASS) && sas_is_configured((string) $SMTP_PASS)) {
        $sent = sas_smtp_send(
            (string) $SMTP_HOST,
            (int) $SMTP_PORT,
            (string) $SMTP_SECURE,
            (string) $SMTP_USER,
            (string) $SMTP_PASS,
            (string) $MAIL_FROM,
            (string) $MAIL_NAME,
            $to,
            $subject,
            $text
        );
        if ($sent) {
            return true;
        }
    }

    $headers = implode("\r\n", [
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        'From: ' . sas_mime_header((string) $MAIL_NAME) . ' <' . $MAIL_FROM . '>',
        'Reply-To: ' . $MAIL_FROM,
        'X-Mailer: SAS-Landing',
    ]);
    return @mail(
        $to,
        sas_mime_header($subject),
        chunk_split(base64_encode($text), 76, "\r\n"),
        $headers
    );
}

/** تطبيع رقم جوال سعودي إلى الصيغة الدولية ‎+9665xxxxxxxx‎ أو null إن لم يكن صحيحًا. */
function sas_normalize_sa_phone(string $phoneRaw): ?string
{
    $phone = preg_replace('/[\s\-()]/', '', $phoneRaw) ?? '';
    if (!preg_match('/^(?:\+966|00966|0)?5\d{8}$/', $phone)) {
        return null;
    }
    if (strpos($phone, '+966') === 0) {
        return $phone;
    }
    if (strpos($phone, '00966') === 0) {
        return '+966' . substr($phone, 5);
    }
    if (strpos($phone, '0') === 0) {
        return '+966' . substr($phone, 1);
    }
    return '+966' . $phone;
}

/** تمويه رقم الجوال لعرضه للعميل، مثل: ‎+966 5•••123‎ */
function sas_mask_phone(string $intlPhone): string
{
    $digits = preg_replace('/\D+/', '', $intlPhone) ?? '';
    if (strlen($digits) < 3) {
        return '•••';
    }
    return '+966 5•••' . substr($digits, -3);
}

/** تمويه البريد الإلكتروني لعرضه للعميل، مثل: ‎a•••@gmail.com‎ */
function sas_mask_email(string $email): string
{
    $parts = explode('@', trim($email), 2);
    if (count($parts) !== 2 || $parts[0] === '') {
        return '•••';
    }
    $first = function_exists('mb_substr')
        ? mb_substr($parts[0], 0, 1, 'UTF-8')
        : substr($parts[0], 0, 1);
    return $first . '•••@' . $parts[1];
}

/**
 * إرسال رمز OTP عبر واتساب من خلال المزوّد المُعدّ في الأعلى.
 *
 * مهم: لا يوجد مزوّد مضبوط بعد، لذا تتحقق الدالة أولًا من ضبط
 * الرابط والمفتاح والمُرسِل، وتُرجع false فورًا إن لم تُضبط
 * (فترسل الواجهة العميل إلى قناة البريد). عند اختيار المزوّد
 * لاحقًا، عدّل شكل الحقول في هذه الدالة فقط ليطابق واجهته
 * (Twilio / Unifonic / Taqnyat / Meta Cloud API ...) — بقية
 * الكود لا يتغير. لا يُسجَّل الرمز في أي سجل هنا.
 */
function sas_whatsapp_otp_send(string $intlPhone, string $code): bool
{
    global $WHATSAPP_API_URL, $WHATSAPP_API_KEY, $WHATSAPP_SENDER;

    if (!function_exists('curl_init')) {
        return false;
    }
    if (!isset($WHATSAPP_API_URL, $WHATSAPP_API_KEY, $WHATSAPP_SENDER)
        || !sas_is_configured((string) $WHATSAPP_API_URL)
        || !sas_is_configured((string) $WHATSAPP_API_KEY)
        || !sas_is_configured((string) $WHATSAPP_SENDER)) {
        return false;
    }

    $message = 'رمز التحقق الخاص بك هو: ' . $code
        . '. أدخله في صفحة طلب دراسة الجدوى لإتمام إرسال طلبك. الرمز صالح لمدة 5 دقائق.';

    // قالب طلب عام؛ عدّل أسماء الحقول هنا فقط حسب واجهة مزوّدك.
    $payload = json_encode([
        'to'      => ltrim($intlPhone, '+'),
        'from'    => (string) $WHATSAPP_SENDER,
        'sender'  => (string) $WHATSAPP_SENDER,
        'channel' => 'whatsapp',
        'type'    => 'otp',
        'message' => $message,
        'body'    => $message,
        'code'    => $code,
    ], JSON_UNESCAPED_UNICODE);

    if ($payload === false) {
        return false;
    }

    $ch = curl_init((string) $WHATSAPP_API_URL);
    if ($ch === false) {
        return false;
    }
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => $payload,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 15,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'Accept: application/json',
            'Authorization: Bearer ' . $WHATSAPP_API_KEY,
        ],
    ]);
    $result = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    return $result !== false && $status >= 200 && $status < 300;
}

/** إرسال رمز OTP إلى بريد العميل عبر نفس قناة إرسال الطلبات. */
function sas_send_otp_email(string $email, string $code): bool
{
    $body = implode("\n", [
        'رمز التحقق الخاص بك هو: ' . $code,
        '',
        'أدخل هذا الرمز في صفحة طلب دراسة الجدوى لإتمام إرسال طلبك.',
        'الرمز صالح لمدة 5 دقائق فقط، ولا تشاركه مع أي شخص.',
        '',
        '— ساس الاقتصادية لدراسات الجدوى',
    ]);
    return sas_send_message($email, 'رمز التحقق - ساس الاقتصادية', $body);
}

/**
 * إرسال رسالة عبر SMTP مباشرة (بدون PHPMailer).
 * يدعم SSL (المنفذ 465) و STARTTLS (المنفذ 587).
 */
function sas_smtp_send(
    string $host,
    int $port,
    string $secure,
    string $user,
    string $pass,
    string $from,
    string $fromName,
    string $to,
    string $subject,
    string $text
): bool {
    $transport = ($secure === 'ssl' ? 'ssl://' : '') . $host . ':' . $port;
    $context = stream_context_create([
        'ssl' => [
            'verify_peer'       => true,
            'verify_peer_name'  => true,
            'SNI_enabled'       => true,
        ],
    ]);

    $errno  = 0;
    $errstr = '';
    $socket = @stream_socket_client(
        $transport,
        $errno,
        $errstr,
        15,
        STREAM_CLIENT_CONNECT,
        $context
    );
    if (!$socket) {
        return false;
    }
    stream_set_timeout($socket, 15);

    $read = static function () use ($socket): string {
        $data = '';
        while (($line = fgets($socket, 515)) !== false) {
            $data .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') {
                break;
            }
        }
        return $data;
    };

    $write = static function (string $command) use ($socket): bool {
        return @fwrite($socket, $command . "\r\n") !== false;
    };

    $code = static function (string $response): string {
        return substr($response, 0, 3);
    };

    $hostname = $_SERVER['SERVER_NAME'] ?? 'localhost';
    $hostname = preg_replace('/[^a-zA-Z0-9.\-]/', '', $hostname) ?: 'localhost';

    if ($code($read()) !== '220') {
        fclose($socket);
        return false;
    }

    $write('EHLO ' . $hostname);
    $read();

    if ($secure === 'tls') {
        $write('STARTTLS');
        if ($code($read()) !== '220') {
            fclose($socket);
            return false;
        }
        if (!@stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
            fclose($socket);
            return false;
        }
        $write('EHLO ' . $hostname);
        $read();
    }

    $write('AUTH LOGIN');
    if ($code($read()) !== '334') {
        fclose($socket);
        return false;
    }
    $write(base64_encode($user));
    if ($code($read()) !== '334') {
        fclose($socket);
        return false;
    }
    $write(base64_encode($pass));
    if ($code($read()) !== '235') {
        fclose($socket);
        return false;
    }

    $write('MAIL FROM:<' . $from . '>');
    if ($code($read()) !== '250') {
        fclose($socket);
        return false;
    }
    $write('RCPT TO:<' . $to . '>');
    $rcpt = $code($read());
    if ($rcpt !== '250' && $rcpt !== '251') {
        fclose($socket);
        return false;
    }
    $write('DATA');
    if ($code($read()) !== '354') {
        fclose($socket);
        return false;
    }

    $headers = [
        'Date: ' . date('r'),
        'From: ' . sas_mime_header($fromName) . ' <' . $from . '>',
        'To: <' . $to . '>',
        'Subject: ' . sas_mime_header($subject),
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
    ];
    $message = implode("\r\n", $headers) . "\r\n\r\n"
        . chunk_split(base64_encode($text), 76, "\r\n");
    $message = preg_replace('/^\./m', '..', $message) ?? $message;

    $write($message . "\r\n.");
    if ($code($read()) !== '250') {
        fclose($socket);
        return false;
    }

    $write('QUIT');
    fclose($socket);

    return true;
}

/* ============================================================
   التحقق من الطلب — إجراءان: request_otp ثم verify_otp
   ============================================================ */
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    sas_respond(false, 'طريقة الطلب غير مسموحة.', 405, ['errorCode' => 'method_not_allowed']);
}

$action = isset($_POST['action']) && is_string($_POST['action']) ? trim($_POST['action']) : '';
$now = time();

if (session_status() === PHP_SESSION_NONE) {
    @session_start();
}

/* ------------------------------------------------------------
   1) طلب رمز تحقق جديد: تحقق كامل، حفظ الطلب في الجلسة،
      توليد الرمز وتخزين الـ Hash فقط، ثم إرساله بالقناة المختارة.
   ------------------------------------------------------------ */
if ($action === 'request_otp') {
    // حقل المصيدة: إذا امتلأ فهو روبوت.
    if (isset($_POST['website']) && is_string($_POST['website']) && trim($_POST['website']) !== '') {
        sas_respond(false, 'تعذّر إرسال الطلب. يرجى المحاولة مرة أخرى.', 400, ['errorCode' => 'spam']);
    }

    $channel = strtolower(sas_line('channel', 20));
    if ($channel !== 'whatsapp' && $channel !== 'email') {
        sas_respond(false, 'يرجى اختيار قناة استلام رمز التحقق.', 422, ['errorCode' => 'invalid_channel']);
    }

    $name     = sas_line('fullName', 120);
    $phoneRaw = sas_line('phone', 30);
    $email    = sas_line('email', 160);
    $project  = sas_line('projectType', 120);
    $city     = sas_line('city', 120);
    $notes    = sas_text('notes', 1500);
    $pageUrl  = sas_line('pageUrl', 300);

    $phone = preg_replace('/[\s\-()]/', '', $phoneRaw) ?? '';
    $intlPhone = sas_normalize_sa_phone($phoneRaw);

    if (function_exists('mb_strlen') ? mb_strlen($name, 'UTF-8') < 3 : strlen($name) < 3) {
        sas_respond(false, 'يرجى كتابة الاسم الكامل (3 أحرف على الأقل).', 422, ['errorCode' => 'invalid_name']);
    }
    if (!preg_match('/^(?:\+966|00966|0)?5\d{8}$/', $phone) || $intlPhone === null) {
        sas_respond(false, 'يرجى إدخال رقم جوال سعودي صحيح مثل 05xxxxxxxx.', 422, ['errorCode' => 'invalid_phone']);
    }
    if ($project === '') {
        sas_respond(false, 'يرجى اختيار نوع المشروع الصناعي.', 422, ['errorCode' => 'invalid_project']);
    }
    if ($channel === 'email') {
        if ($email === '' || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
            sas_respond(false, 'يرجى إدخال بريد إلكتروني صحيح لاستلام رمز التحقق.', 422, ['errorCode' => 'invalid_email']);
        }
    } elseif ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
        sas_respond(false, 'يرجى تصحيح البريد الإلكتروني أو تركه فارغًا.', 422, ['errorCode' => 'invalid_email']);
    }

    // تبريد بين طلبَي رمز متتاليين (يُحتسَب من آخر رمز وصل فعليًا).
    if (isset($_SESSION['sas_otp_last_sent'])) {
        $remaining = (int) $OTP_RESEND_COOLDOWN - ($now - (int) $_SESSION['sas_otp_last_sent']);
        if ($remaining > 0) {
            sas_respond(
                false,
                'يرجى الانتظار ' . $remaining . ' ثانية قبل طلب رمز جديد.',
                429,
                ['errorCode' => 'rate_limited', 'resendAfter' => $remaining]
            );
        }
    }

    // حد أقصى لعدد الرموز الصادرة للجلسة خلال النافذة الزمنية.
    $windowStart = isset($_SESSION['sas_otp_window_start']) ? (int) $_SESSION['sas_otp_window_start'] : 0;
    if ($windowStart === 0 || ($now - $windowStart) >= (int) $OTP_REQUEST_WINDOW) {
        $_SESSION['sas_otp_window_start'] = $now;
        $_SESSION['sas_otp_request_count'] = 0;
        $windowStart = $now;
    }
    if ((int) ($_SESSION['sas_otp_request_count'] ?? 0) >= (int) $OTP_MAX_REQUESTS) {
        $retryAfter = max(0, (int) $OTP_REQUEST_WINDOW - ($now - $windowStart));
        sas_respond(
            false,
            'تم تجاوز عدد محاولات طلب الرمز المسموح. يرجى المحاولة لاحقًا.',
            429,
            ['errorCode' => 'rate_limited', 'resendAfter' => $retryAfter]
        );
    }

    // توليد الرمز: الكود نفسه لا يُخزَّن ولا يُعاد للمتصفح أبدًا — الـ Hash فقط.
    $maxCode = (int) (10 ** (int) $OTP_CODE_LENGTH) - 1;
    $code = str_pad((string) random_int(0, $maxCode), (int) $OTP_CODE_LENGTH, '0', STR_PAD_LEFT);
    $destination = $channel === 'whatsapp' ? $intlPhone : $email;

    $sentOtp = $channel === 'whatsapp'
        ? sas_whatsapp_otp_send($intlPhone, $code)
        : sas_send_otp_email($email, $code);

    if (!$sentOtp) {
        $message = $channel === 'whatsapp'
            ? 'تعذّر إرسال الرمز عبر واتساب حاليًا. جرّب استلام الرمز على البريد الإلكتروني.'
            : 'تعذّر إرسال الرمز إلى بريدك حاليًا. يرجى المحاولة لاحقًا.';
        sas_respond(false, $message, 502, ['errorCode' => 'send_failed', 'channel' => $channel]);
    }

    // حفظ الطلب المعلّق والرمز: الرمز الجديد يُبطل أي رمز سابق فورًا.
    $_SESSION['sas_pending_lead'] = [
        'fullName'    => $name,
        'phone'       => $phoneRaw,
        'phoneIntl'   => $intlPhone,
        'email'       => $email,
        'projectType' => $project,
        'city'        => $city,
        'notes'       => $notes,
        'pageUrl'     => $pageUrl,
    ];
    $_SESSION['sas_otp'] = [
        'hash'        => password_hash($code, PASSWORD_DEFAULT),
        'expiresAt'   => $now + (int) $OTP_EXPIRY_SECONDS,
        'attempts'    => 0,
        'channel'     => $channel,
        'destination' => $destination,
        'lastSentAt'  => $now,
    ];
    $_SESSION['sas_otp_last_sent'] = $now;
    $_SESSION['sas_otp_request_count'] = (int) ($_SESSION['sas_otp_request_count'] ?? 0) + 1;
    session_write_close();

    sas_respond(
        true,
        $channel === 'whatsapp'
            ? 'تم إرسال رمز التحقق عبر واتساب.'
            : 'تم إرسال رمز التحقق إلى بريدك الإلكتروني.',
        200,
        [
            'channel'           => $channel,
            'maskedDestination' => $channel === 'whatsapp'
                ? sas_mask_phone($intlPhone)
                : sas_mask_email($email),
            'resendAfter'       => (int) $OTP_RESEND_COOLDOWN,
            'expiresIn'         => (int) $OTP_EXPIRY_SECONDS,
            'codeLength'        => (int) $OTP_CODE_LENGTH,
        ]
    );
}

/* ------------------------------------------------------------
   2) التحقق من الرمز: البيانات من جلسة السيرفر فقط.
      عند الصحة يُرسَل الطلب النهائي فورًا في نفس الطلب.
   ------------------------------------------------------------ */
if ($action === 'verify_otp') {
    $codeInput = isset($_POST['otp']) && is_string($_POST['otp'])
        ? (preg_replace('/\D+/', '', $_POST['otp']) ?? '')
        : '';

    if (strlen($codeInput) !== (int) $OTP_CODE_LENGTH) {
        sas_respond(false, 'يرجى إدخال رمز التحقق كاملًا (' . (int) $OTP_CODE_LENGTH . ' أرقام).', 422, [
            'errorCode'    => 'invalid_code',
            'attemptsLeft' => null,
        ]);
    }

    if (!isset($_SESSION['sas_otp']) || !is_array($_SESSION['sas_otp'])
        || !isset($_SESSION['sas_pending_lead']) || !is_array($_SESSION['sas_pending_lead'])) {
        sas_respond(false, 'انتهت جلسة التحقق أو لم يُطلب رمز بعد. يرجى إعادة إرسال النموذج.', 400, [
            'errorCode' => 'no_pending',
        ]);
    }

    $otp = $_SESSION['sas_otp'];

    if ($now > (int) ($otp['expiresAt'] ?? 0)) {
        unset($_SESSION['sas_otp']);
        session_write_close();
        sas_respond(false, 'انتهى رمز التحقق. يرجى طلب رمز جديد.', 422, [
            'errorCode'    => 'expired',
            'attemptsLeft' => 0,
        ]);
    }

    if ((int) ($otp['attempts'] ?? 0) >= (int) $OTP_MAX_ATTEMPTS) {
        unset($_SESSION['sas_otp']);
        session_write_close();
        sas_respond(false, 'تم تجاوز عدد محاولات التحقق. يرجى طلب رمز جديد.', 429, [
            'errorCode'    => 'attempts_exceeded',
            'attemptsLeft' => 0,
        ]);
    }

    if (!password_verify($codeInput, (string) ($otp['hash'] ?? ''))) {
        $_SESSION['sas_otp']['attempts'] = (int) ($otp['attempts'] ?? 0) + 1;
        $attemptsLeft = max(0, (int) $OTP_MAX_ATTEMPTS - (int) $_SESSION['sas_otp']['attempts']);
        if ($attemptsLeft === 0) {
            unset($_SESSION['sas_otp']);
            session_write_close();
            sas_respond(false, 'تم تجاوز عدد محاولات التحقق. يرجى طلب رمز جديد.', 429, [
                'errorCode'    => 'attempts_exceeded',
                'attemptsLeft' => 0,
            ]);
        }
        session_write_close();
        sas_respond(false, 'الرمز غير صحيح. تبقّى ' . $attemptsLeft . ' من المحاولات.', 422, [
            'errorCode'    => 'invalid_code',
            'attemptsLeft' => $attemptsLeft,
        ]);
    }

    // الكود صحيح: استخرج الطلب من الجلسة وامسح بيانات التحقق قبل الإرسال النهائي.
    $pending = $_SESSION['sas_pending_lead'];
    unset($_SESSION['sas_otp'], $_SESSION['sas_pending_lead']);

    // الحد الزمني الأصلي يطبَّق الآن على الإرسال النهائي فقط (لا على طلب الرمز).
    if (isset($_SESSION['sas_last_submit']) && ($now - (int) $_SESSION['sas_last_submit']) < $MIN_SECONDS) {
        session_write_close();
        sas_respond(false, 'تم استلام طلبك بالفعل، يرجى الانتظار قليلًا قبل إعادة الإرسال.', 429, [
            'errorCode' => 'already_submitted',
        ]);
    }
    $_SESSION['sas_last_submit'] = $now;
    session_write_close();

    $subject = 'طلب دراسة جدوى مشروع صناعي - الموقع';
    $body = implode("\n", [
        'طلب دراسة جدوى مشروع صناعي',
        '----------------------------------------',
        'الاسم: ' . (string) ($pending['fullName'] ?? ''),
        'الجوال: ' . (string) ($pending['phone'] ?? ''),
        'البريد الإلكتروني: ' . ((string) ($pending['email'] ?? '') !== '' ? (string) $pending['email'] : '—'),
        'نوع المشروع: ' . (string) ($pending['projectType'] ?? ''),
        'المدينة: ' . ((string) ($pending['city'] ?? '') !== '' ? (string) $pending['city'] : '—'),
        'تفاصيل إضافية: ' . ((string) ($pending['notes'] ?? '') !== '' ? (string) $pending['notes'] : '—'),
        '----------------------------------------',
        'تاريخ الإرسال: ' . date('Y-m-d H:i:s'),
        'رابط الصفحة: ' . ((string) ($pending['pageUrl'] ?? '') !== '' ? (string) $pending['pageUrl'] : '—'),
    ]);

    if (!sas_send_message($MAIL_TO, $subject, $body)) {
        sas_respond(false, 'تعذّر إرسال الطلب حاليًا. يرجى المحاولة مرة أخرى بعد قليل.', 500, [
            'errorCode' => 'send_failed',
        ]);
    }

    sas_respond(true, 'تم إرسال طلبك بنجاح، وسيتواصل معك فريقنا خلال 24 ساعة عمل.');
}

/* ------------------------------------------------------------
   أي مسار آخر: لا إرسال نهائي دون تحقق OTP ناجح.
   ------------------------------------------------------------ */
if (session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}
sas_respond(false, 'يرجى إتمام التحقق من رمز OTP قبل إرسال الطلب.', 400, [
    'errorCode' => 'otp_required',
]);
