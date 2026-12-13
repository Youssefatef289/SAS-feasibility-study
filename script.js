document.documentElement.classList.add("js");

/* =========================================================
   SAS Landing Page — Interactions
   ========================================================= */
(function () {
  "use strict";

  var header = document.getElementById("siteHeader");
  var menuBtn = document.getElementById("menuBtn");
  var toTop = document.getElementById("toTop");
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Sticky header + back to top ---------- */
  function onScroll() {
    if (header) header.classList.toggle("scrolled", window.scrollY > 8);
    if (toTop) toTop.classList.toggle("show", window.scrollY > 700);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if (toTop) {
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
    });
  }

  /* ---------- Mobile menu ---------- */
  if (menuBtn && header) {
    menuBtn.addEventListener("click", function () {
      var open = header.classList.toggle("menu-open");
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.setAttribute(
        "aria-label",
        open ? "إغلاق القائمة" : "فتح القائمة"
      );
    });

    document.querySelectorAll("#mobileNav a").forEach(function (link) {
      link.addEventListener("click", function () {
        header.classList.remove("menu-open");
        menuBtn.setAttribute("aria-expanded", "false");
        menuBtn.setAttribute("aria-label", "فتح القائمة");
      });
    });
  }

  /* ---------- Reveal on scroll ---------- */
  var revealEls = document.querySelectorAll(".reveal");
  if (reduceMotion || !("IntersectionObserver" in window)) {
    revealEls.forEach(function (el) {
      el.classList.add("is-visible");
    });
  } else {
    var revealObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          entry.target.classList.toggle(
            "is-visible",
            entry.isIntersecting
          );
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach(function (el) {
      revealObserver.observe(el);
    });
  }

  /* ---------- Animated counters ---------- */
  var counters = document.querySelectorAll(".num[data-count]");

  function runCounter(el) {
    var target = parseFloat(el.getAttribute("data-count"));
    var decimals = parseInt(el.getAttribute("data-decimals") || "0", 10);

    function paint(value) {
      el.textContent = decimals
        ? value.toFixed(decimals)
        : Math.round(value).toLocaleString("en-US");
    }

    if (reduceMotion) {
      paint(target);
      return;
    }

    var duration = 1400;
    var startTime = null;

    function step(timestamp) {
      if (startTime === null) startTime = timestamp;
      var progress = Math.min((timestamp - startTime) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      paint(target * eased);
      if (progress < 1) window.requestAnimationFrame(step);
    }
    window.requestAnimationFrame(step);
  }

  if (counters.length) {
    if ("IntersectionObserver" in window && !reduceMotion) {
      var counterObserver = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              runCounter(entry.target);
              counterObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.5 }
      );
      counters.forEach(function (counter) {
        counterObserver.observe(counter);
      });
    } else {
      counters.forEach(runCounter);
    }
  }

  /* ---------- Lead form + OTP verification ---------- */
  var form = document.getElementById("leadForm");
  if (form) {
    var nameInput = document.getElementById("fullName");
    var phoneInput = document.getElementById("phone");
    var emailInput = document.getElementById("email");
    var projectInput = document.getElementById("projectType");
    var cityInput = document.getElementById("city");
    var notesInput = document.getElementById("notes");
    var successBox = document.getElementById("formSuccess");
    var successLink = document.getElementById("successLink");
    var errorBox = document.getElementById("formError");
    var submitBtn = document.getElementById("leadSubmit");

    /* OTP modal elements */
    var otpModal = document.getElementById("otpModal");
    var otpStepChannel = document.getElementById("otpStepChannel");
    var otpStepCode = document.getElementById("otpStepCode");
    var otpChooseWhatsapp = document.getElementById("otpChooseWhatsapp");
    var otpChooseEmail = document.getElementById("otpChooseEmail");
    var otpPhoneMasked = document.getElementById("otpPhoneMasked");
    var otpEmailMasked = document.getElementById("otpEmailMasked");
    var otpSentTo = document.getElementById("otpSentTo");
    var otpErrorEl = document.getElementById("otpError");
    var otpStatusEl = document.getElementById("otpStatus");
    var otpExpiryEl = document.getElementById("otpExpiryText");
    var otpResendBtn = document.getElementById("otpResend");
    var otpResendTimerEl = document.getElementById("otpResendTimer");
    var otpChangeBtn = document.getElementById("otpChangeChannel");
    var otpCloseBtn = document.getElementById("otpClose");
    var otpCancelBtn = document.getElementById("otpCancel");
    var otpCodeBox = document.getElementById("otpCodeInputs");
    var otpInputs = otpCodeBox
      ? Array.prototype.slice.call(otpCodeBox.querySelectorAll(".otp-code-input"))
      : [];

    var otpChannel = null;
    var otpCodeSent = false;
    var otpRequesting = false;
    var otpVerifying = false;
    var otpResendRemaining = 0;
    var otpResendTimerId = null;
    var otpExpiryTimerId = null;
    var otpExpiresAtMs = 0;
    var lastFocusedEl = null;

    function otpIsBusy() {
      return otpRequesting || otpVerifying;
    }

    function fieldOf(input) {
      return input ? input.closest(".field") : null;
    }

    function setError(input, message) {
      var field = fieldOf(input);
      if (!field) return;
      field.classList.add("invalid");
      var err = field.querySelector(".err");
      if (err) err.textContent = message;
    }

    function clearError(input) {
      var field = fieldOf(input);
      if (!field) return;
      field.classList.remove("invalid");
    }

    function isValidEmail(value) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value || "");
    }

    function validate() {
      var ok = true;

      if (!nameInput.value.trim() || nameInput.value.trim().length < 3) {
        setError(nameInput, "يرجى كتابة الاسم الكامل (3 أحرف على الأقل).");
        ok = false;
      } else {
        clearError(nameInput);
      }

      var phone = phoneInput.value.replace(/[\s\-()]/g, "");
      if (!/^(?:\+966|00966|0)?5\d{8}$/.test(phone)) {
        setError(phoneInput, "يرجى إدخال رقم جوال سعودي صحيح مثل 05xxxxxxxx.");
        ok = false;
      } else {
        clearError(phoneInput);
      }

      /* البريد اختياري في الفورم، لكن إن كُتب بصيغة خاطئة يُصحَّح فورًا. */
      var emailVal = emailInput ? emailInput.value.trim() : "";
      if (emailInput) {
        if (emailVal && !isValidEmail(emailVal)) {
          setError(emailInput, "يرجى إدخال بريد إلكتروني صحيح أو تركه فارغًا.");
          ok = false;
        } else {
          clearError(emailInput);
        }
      }

      if (!projectInput.value) {
        setError(projectInput, "يرجى اختيار نوع المشروع الصناعي.");
        ok = false;
      } else {
        clearError(projectInput);
      }

      return ok;
    }

    [nameInput, phoneInput, emailInput, projectInput, cityInput, notesInput].forEach(
      function (input) {
        if (!input) return;
        input.addEventListener("input", function () {
          clearError(input);
        });
        input.addEventListener("change", function () {
          clearError(input);
        });
      }
    );

    /* يُستخدم فقط بعد نجاح التحقق (رابط «راسلنا عبر واتساب» في رسالة النجاح). */
    function buildWhatsAppUrl() {
      var message =
        "طلب دراسة جدوى مشروع صناعي\n\n" +
        "الاسم: " + nameInput.value.trim() + "\n" +
        "الجوال: " + phoneInput.value.trim() + "\n" +
        "البريد الإلكتروني: " + (emailInput && emailInput.value.trim() ? emailInput.value.trim() : "—") + "\n" +
        "نوع المشروع: " + projectInput.value + "\n" +
        "المدينة: " + (cityInput.value.trim() || "—") + "\n" +
        "تفاصيل إضافية: " + (notesInput.value.trim() || "—");

      return "https://wa.me/966552253111?text=" + encodeURIComponent(message);
    }

    function hideNotices() {
      if (successBox) successBox.classList.remove("show");
      if (errorBox) errorBox.classList.remove("show");
    }

    function showSuccess() {
      if (successBox) {
        successBox.classList.add("show");
        successBox.scrollIntoView({
          behavior: typeof reduceMotion !== "undefined" && reduceMotion ? "auto" : "smooth",
          block: "center",
        });
      }
    }

    /* ---------- OTP: helpers ---------- */

    function maskPhoneDisplay(raw) {
      var digits = String(raw || "").replace(/\D/g, "");
      var last3 = digits.slice(-3);
      if (!last3 || last3.length < 3) return "رقم الجوال المُدخل";
      if (digits.indexOf("966") === 0 || digits.length > 10) return "+966 5•••" + last3;
      return "05•••" + last3;
    }

    function maskEmailDisplay(raw) {
      var val = String(raw || "").trim();
      var at = val.indexOf("@");
      if (at < 1) return "بريدك في النموذج";
      return val.charAt(0) + "•••@" + val.slice(at + 1);
    }

    function refreshChannelLabels() {
      if (otpPhoneMasked) otpPhoneMasked.textContent = maskPhoneDisplay(phoneInput.value);
      if (otpEmailMasked) {
        otpEmailMasked.textContent = emailInput && emailInput.value.trim()
          ? maskEmailDisplay(emailInput.value)
          : "أضف بريدك في النموذج أولًا";
      }
    }

    function getOtpCode() {
      return otpInputs.map(function (input) { return input.value; }).join("");
    }

    function setOtpInputsDisabled(disabled) {
      otpInputs.forEach(function (input) {
        input.disabled = disabled;
      });
    }

    function clearOtpCode(focusFirst) {
      otpInputs.forEach(function (input) {
        input.value = "";
      });
      if (focusFirst && otpInputs[0]) otpInputs[0].focus();
    }

    function setOtpError(message) {
      if (!otpErrorEl) return;
      if (message) {
        otpErrorEl.textContent = message;
        otpErrorEl.classList.add("show");
        if (otpCodeBox) {
          otpCodeBox.classList.add("has-error");
          otpCodeBox.classList.remove("shake");
          void otpCodeBox.offsetWidth;
          otpCodeBox.classList.add("shake");
        }
      } else {
        otpErrorEl.textContent = "";
        otpErrorEl.classList.remove("show");
        if (otpCodeBox) otpCodeBox.classList.remove("has-error", "shake");
      }
    }

    function setOtpStatus(message) {
      if (otpStatusEl) otpStatusEl.textContent = message || "";
    }

    function formatCountdown(totalSeconds) {
      var s = Math.max(0, Math.floor(totalSeconds));
      var m = Math.floor(s / 60);
      var r = s % 60;
      return (m < 10 ? "0" : "") + m + ":" + (r < 10 ? "0" : "") + r;
    }

    function stopOtpTimers() {
      if (otpResendTimerId) {
        clearInterval(otpResendTimerId);
        otpResendTimerId = null;
      }
      if (otpExpiryTimerId) {
        clearInterval(otpExpiryTimerId);
        otpExpiryTimerId = null;
      }
    }

    function updateResendButton() {
      if (!otpResendBtn) return;
      if (otpResendTimerEl) {
        otpResendTimerEl.textContent = otpResendRemaining > 0 ? "(" + otpResendRemaining + " ث)" : "";
      }
      otpResendBtn.disabled = otpIsBusy() || otpResendRemaining > 0;
    }

    function startResendCountdown(seconds) {
      if (otpResendTimerId) clearInterval(otpResendTimerId);
      otpResendRemaining = Math.max(0, parseInt(seconds, 10) || 0);
      updateResendButton();
      if (otpResendRemaining <= 0) return;
      otpResendTimerId = setInterval(function () {
        otpResendRemaining -= 1;
        if (otpResendRemaining <= 0) {
          otpResendRemaining = 0;
          if (otpResendTimerId) clearInterval(otpResendTimerId);
          otpResendTimerId = null;
        }
        updateResendButton();
      }, 1000);
    }

    function startExpiryCountdown(seconds) {
      if (otpExpiryTimerId) clearInterval(otpExpiryTimerId);
      var total = Math.max(0, parseInt(seconds, 10) || 0);
      otpExpiresAtMs = Date.now() + total * 1000;
      function tick() {
        if (!otpExpiryEl) return;
        var left = Math.ceil((otpExpiresAtMs - Date.now()) / 1000);
        otpExpiryEl.textContent = left > 0
          ? "الرمز صالح لمدة " + formatCountdown(left)
          : "انتهى الرمز — اطلب رمزًا جديدًا.";
        if (left <= 0 && otpExpiryTimerId) {
          clearInterval(otpExpiryTimerId);
          otpExpiryTimerId = null;
        }
      }
      tick();
      otpExpiryTimerId = setInterval(tick, 500);
    }

    function showOtpStep(step) {
      var isChannel = step === "channel";
      if (otpStepChannel) otpStepChannel.hidden = !isChannel;
      if (otpStepCode) otpStepCode.hidden = isChannel;
    }

    function openOtpModal() {
      if (!otpModal) {
        if (errorBox) errorBox.classList.add("show");
        return;
      }
      lastFocusedEl = document.activeElement;
      otpChannel = null;
      refreshChannelLabels();
      clearOtpCode(false);
      setOtpError("");
      setOtpStatus("");
      showOtpStep("channel");
      otpModal.classList.add("show");
      otpModal.setAttribute("aria-hidden", "false");
      document.body.classList.add("otp-open");
      window.setTimeout(function () {
        if (otpChooseWhatsapp) otpChooseWhatsapp.focus();
      }, 30);
    }

    function closeOtpModal(focusBack) {
      if (!otpModal || otpIsBusy()) return false;
      otpModal.classList.remove("show");
      otpModal.setAttribute("aria-hidden", "true");
      document.body.classList.remove("otp-open");
      stopOtpTimers();
      otpResendRemaining = 0;
      otpExpiresAtMs = 0;
      otpChannel = null;
      otpCodeSent = false;
      clearOtpCode(false);
      setOtpError("");
      setOtpStatus("");
      if (otpExpiryEl) otpExpiryEl.textContent = "";
      updateResendButton();
      if (focusBack) {
        var target = lastFocusedEl && document.contains(lastFocusedEl) ? lastFocusedEl : submitBtn;
        if (target && target.focus) target.focus();
      }
      return true;
    }

    function focusOtpResendOrChange() {
      if (otpResendBtn && !otpResendBtn.disabled) {
        otpResendBtn.focus();
      } else if (otpChangeBtn) {
        otpChangeBtn.focus();
      }
    }

    /* ---------- OTP: request code ---------- */

    function handleRequestError(channel, isResend, result) {
      var message = (result && result.message) || "تعذّر إرسال رمز التحقق. يرجى المحاولة مرة أخرى.";
      var errorCode = (result && result.errorCode) || "";

      if (errorCode === "send_failed" && !isResend) {
        /* لم يصل الكود أصلًا: نرجع لاختيار القناة ليجرّب العميل وسيلة أخرى فورًا. */
        showOtpStep("channel");
        setOtpInputsDisabled(false);
        clearOtpCode(false);
        setOtpStatus("");
        setOtpError(message);
        var fallbackBtn = channel === "whatsapp" ? otpChooseEmail : otpChooseWhatsapp;
        if (fallbackBtn) fallbackBtn.focus();
        return;
      }

      if (errorCode === "rate_limited" && result && result.resendAfter) {
        if (isResend || otpCodeSent) {
          showOtpStep("code");
          setOtpInputsDisabled(false);
          setOtpError(message);
          startResendCountdown(result.resendAfter);
          if (otpInputs[0]) otpInputs[0].focus();
        } else {
          showOtpStep("channel");
          setOtpError(message);
          if (otpChooseWhatsapp) otpChooseWhatsapp.focus();
        }
        return;
      }

      if (isResend || otpCodeSent) {
        showOtpStep("code");
        setOtpInputsDisabled(false);
        setOtpError(message);
      } else {
        showOtpStep("channel");
        setOtpError(message);
      }
    }

    function requestOtp(channel, isResend) {
      if (otpIsBusy() || !otpModal) return;

      if (channel === "email") {
        var em = emailInput ? emailInput.value.trim() : "";
        if (!em || !isValidEmail(em)) {
          closeOtpModal(false);
          if (emailInput) {
            setError(emailInput, "يرجى إدخال بريد إلكتروني صحيح لاستلام رمز التحقق.");
            emailInput.scrollIntoView({
              behavior: typeof reduceMotion !== "undefined" && reduceMotion ? "auto" : "smooth",
              block: "center",
            });
            emailInput.focus();
          }
          return;
        }
        clearError(emailInput);
      }

      otpChannel = channel;
      otpRequesting = true;
      setOtpError("");
      showOtpStep("code");
      setOtpInputsDisabled(true);
      if (otpSentTo) {
        otpSentTo.textContent = channel === "whatsapp"
          ? maskPhoneDisplay(phoneInput.value)
          : maskEmailDisplay(emailInput ? emailInput.value : "");
      }
      setOtpStatus("جارٍ إرسال رمز التحقق…");
      updateResendButton();

      var data = new FormData(form);
      data.append("action", "request_otp");
      data.append("channel", channel);
      data.append("pageUrl", window.location.href);

      fetch("send.php", {
        method: "POST",
        body: data,
        headers: { Accept: "application/json" },
        credentials: "same-origin",
      })
        .then(function (response) {
          return response.json().catch(function () {
            return { success: false };
          });
        })
        .then(function (result) {
          otpRequesting = false;
          if (result && result.success) {
            otpCodeSent = true;
            setOtpInputsDisabled(false);
            clearOtpCode(true);
            if (result.maskedDestination && otpSentTo) {
              otpSentTo.textContent = result.maskedDestination;
            }
            setOtpStatus(result.message || "تم إرسال رمز التحقق.");
            startResendCountdown(result.resendAfter || 60);
            startExpiryCountdown(result.expiresIn || 300);
          } else {
            handleRequestError(channel, isResend, result);
          }
          updateResendButton();
        })
        .catch(function () {
          otpRequesting = false;
          handleRequestError(channel, isResend, null);
          updateResendButton();
        });
    }

    /* ---------- OTP: verify (auto-submit on completion) ---------- */

    function handleOtpSuccess() {
      if (successLink) successLink.href = buildWhatsAppUrl();
      closeOtpModal(false);
      form.reset();
      hideNotices();
      showSuccess();
    }

    function handleVerifyError(result) {
      var message = (result && result.message) || "الرمز غير صحيح. يرجى المحاولة مرة أخرى.";
      var errorCode = (result && result.errorCode) || "";
      setOtpStatus("");

      if (errorCode === "already_submitted") {
        handleOtpSuccess();
        return;
      }

      /* في كل الأخطاء التالية بيانات الفورم سليمة ولا تُصفَّر. */
      if (errorCode === "invalid_code") {
        setOtpError(message);
        clearOtpCode(true);
        setOtpInputsDisabled(false);
      } else if (errorCode === "expired" || errorCode === "attempts_exceeded") {
        setOtpError(message);
        clearOtpCode(false);
        setOtpInputsDisabled(true);
        setOtpStatus("يمكنك طلب رمز جديد من زر إعادة الإرسال.");
        focusOtpResendOrChange();
      } else if (errorCode === "no_pending") {
        setOtpError(message);
        clearOtpCode(false);
        setOtpInputsDisabled(true);
        setOtpStatus("أغلق النافذة وأرسل النموذج من جديد.");
        if (otpChangeBtn) otpChangeBtn.focus();
      } else if (errorCode === "send_failed") {
        setOtpError(message);
        clearOtpCode(false);
        setOtpInputsDisabled(true);
        startResendCountdown(0);
        setOtpStatus("تم التحقق من الرمز، لكن تعذّر إرسال الطلب. اطلب رمزًا جديدًا لإعادة المحاولة.");
        focusOtpResendOrChange();
      } else {
        setOtpError(message);
        clearOtpCode(true);
        setOtpInputsDisabled(false);
      }
    }

    function verifyOtp(code) {
      if (otpIsBusy() || !code || code.length !== 6) return;

      otpVerifying = true;
      setOtpError("");
      setOtpStatus("جارٍ التحقق من الرمز…");
      setOtpInputsDisabled(true);
      updateResendButton();

      var data = new FormData();
      data.append("action", "verify_otp");
      data.append("otp", code);

      fetch("send.php", {
        method: "POST",
        body: data,
        headers: { Accept: "application/json" },
        credentials: "same-origin",
      })
        .then(function (response) {
          return response.json().catch(function () {
            return { success: false };
          });
        })
        .then(function (result) {
          otpVerifying = false;
          if (result && result.success) {
            handleOtpSuccess();
          } else {
            handleVerifyError(result);
          }
          updateResendButton();
        })
        .catch(function () {
          otpVerifying = false;
          setOtpInputsDisabled(false);
          setOtpStatus("");
          setOtpError("تعذّر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
          if (otpInputs[0]) otpInputs[0].focus();
          updateResendButton();
        });
    }

    /* ⚡ الإرسال الفوري: اكتمال الرقم السادس يُطلق التحقق تلقائيًا. */
    function maybeAutoVerify() {
      if (otpIsBusy()) return;
      var code = getOtpCode();
      if (code.length === 6) verifyOtp(code);
    }

    function fillOtpFrom(startIndex, rawDigits) {
      var digits = String(rawDigits || "").replace(/\D/g, "");
      if (!digits || !otpInputs.length) return;
      var pos = startIndex;
      for (var i = 0; i < digits.length && pos < otpInputs.length; i++, pos++) {
        otpInputs[pos].value = digits.charAt(i);
      }
      var next = Math.min(pos, otpInputs.length - 1);
      if (otpInputs[next]) otpInputs[next].focus();
      maybeAutoVerify();
    }

    otpInputs.forEach(function (input, index) {
      input.addEventListener("input", function () {
        if (otpIsBusy()) return;
        setOtpError("");
        var digits = input.value.replace(/\D/g, "");
        if (!digits) {
          input.value = "";
          return;
        }
        if (digits.length > 1) {
          /* لصق أو تعبئة تلقائية وصلت في خانة واحدة. */
          fillOtpFrom(index, digits);
          return;
        }
        input.value = digits;
        if (index < otpInputs.length - 1) otpInputs[index + 1].focus();
        maybeAutoVerify();
      });

      input.addEventListener("keydown", function (event) {
        if (otpIsBusy()) return;
        if (event.key === "Backspace" && !input.value && index > 0) {
          event.preventDefault();
          otpInputs[index - 1].value = "";
          otpInputs[index - 1].focus();
        } else if (event.key === "ArrowRight" && index < otpInputs.length - 1) {
          event.preventDefault();
          otpInputs[index + 1].focus();
        } else if (event.key === "ArrowLeft" && index > 0) {
          event.preventDefault();
          otpInputs[index - 1].focus();
        }
      });
    });

    if (otpCodeBox) {
      otpCodeBox.addEventListener("paste", function (event) {
        if (otpIsBusy()) return;
        var text = "";
        if (event.clipboardData && event.clipboardData.getData) {
          text = event.clipboardData.getData("text");
        }
        var digits = String(text || "").replace(/\D/g, "");
        if (!digits) return;
        event.preventDefault();
        var start = 0;
        otpInputs.forEach(function (input, idx) {
          if (input === event.target) start = idx;
        });
        fillOtpFrom(start, digits);
      });
    }

    /* ---------- OTP modal actions ---------- */

    if (otpChooseWhatsapp) {
      otpChooseWhatsapp.addEventListener("click", function () {
        requestOtp("whatsapp", false);
      });
    }

    if (otpChooseEmail) {
      otpChooseEmail.addEventListener("click", function () {
        requestOtp("email", false);
      });
    }

    if (otpResendBtn) {
      otpResendBtn.addEventListener("click", function () {
        if (otpIsBusy() || otpResendRemaining > 0 || !otpChannel) return;
        requestOtp(otpChannel, true);
      });
    }

    if (otpChangeBtn) {
      otpChangeBtn.addEventListener("click", function () {
        if (otpIsBusy()) return;
        refreshChannelLabels();
        clearOtpCode(false);
        setOtpError("");
        setOtpStatus("");
        showOtpStep("channel");
        if (otpChooseWhatsapp) otpChooseWhatsapp.focus();
      });
    }

    if (otpCloseBtn) {
      otpCloseBtn.addEventListener("click", function () {
        closeOtpModal(true);
      });
    }

    if (otpCancelBtn) {
      otpCancelBtn.addEventListener("click", function () {
        closeOtpModal(true);
      });
    }

    if (otpModal) {
      otpModal.addEventListener("click", function (event) {
        if (event.target === otpModal) closeOtpModal(true);
      });

      /* حصر التركيز داخل النافذة + إغلاق بـ ESC (لا أثناء التحقق). */
      otpModal.addEventListener("keydown", function (event) {
        if (event.key === "Escape") {
          if (!otpIsBusy()) {
            event.preventDefault();
            closeOtpModal(true);
          }
          return;
        }
        if (event.key !== "Tab") return;
        var focusables = Array.prototype.slice.call(
          otpModal.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter(function (el) {
          return el.offsetParent !== null || el === document.activeElement;
        });
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });
    }

    refreshChannelLabels();
    updateResendButton();

    /* ---------- Form submit: validate, then open OTP modal ---------- */

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (otpIsBusy()) return;

      hideNotices();

      if (!validate()) {
        var firstInvalid = form.querySelector(".field.invalid input, .field.invalid select");
        if (firstInvalid) firstInvalid.focus();
        return;
      }

      openOtpModal();
    });
  }

  /* ---------- Studies slider ---------- */
  var slider = document.getElementById("studiesSlider");
  if (slider) {
    var viewport = document.getElementById("studiesViewport");
    var track = document.getElementById("studiesTrack");
    var prevBtn = document.getElementById("studiesPrev");
    var nextBtn = document.getElementById("studiesNext");
    var dotsBox = document.getElementById("studiesDots");
    var originals = Array.prototype.slice.call(track.children);
    var total = originals.length;
    var per = 3;
    var position = 0;
    var step = 0;
    var locked = false;
    var lockTimer = null;
    var normalizeTimer = null;
    var autoTimer = null;
    var paused = false;
    var inView = false;
    var pressX = null;
    var swiped = false;
    var swipeResetTimer = null;
    var resizeTimer = null;
    var hoverPause =
      window.matchMedia &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    function readPer() {
      var value = parseInt(
        getComputedStyle(slider).getPropertyValue("--per"),
        10
      );
      return value > 0 ? value : 1;
    }

    function readGap() {
      var styles = getComputedStyle(track);
      var gap = parseFloat(styles.columnGap || styles.gap);
      return isNaN(gap) ? 24 : gap;
    }

    function measure() {
      var first = track.children[0];
      if (!first) return;
      step = first.getBoundingClientRect().width + readGap();
    }

    function rtlSign() {
      return getComputedStyle(slider).direction === "rtl" ? 1 : -1;
    }

    function paint() {
      track.style.transform =
        "translate3d(" + rtlSign() * position * step + "px, 0, 0)";
    }

    function jumpTo(pos) {
      position = pos;
      track.style.transition = "none";
      paint();
      void track.offsetWidth;
      setTimeout(function () {
        track.style.transition = "";
        locked = false;
      }, 30);
    }

    function activePage() {
      var page = Math.floor((position % total) / per);
      return Math.max(0, page);
    }

    function updateDots() {
      if (!dotsBox) return;
      var page = activePage();
      Array.prototype.forEach.call(dotsBox.children, function (dot, i) {
        var on = i === page;
        dot.classList.toggle("active", on);
        dot.setAttribute("aria-current", on ? "true" : "false");
      });
    }

    function buildDots() {
      if (!dotsBox) return;
      var pages = Math.round(total / per);
      dotsBox.innerHTML = "";
      for (var i = 0; i < pages; i++) {
        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "dot" + (i === 0 ? " active" : "");
        dot.setAttribute("aria-label", "الشريحة " + (i + 1));
        dot.setAttribute("aria-current", i === 0 ? "true" : "false");
        (function (page) {
          dot.addEventListener("click", function () {
            goToPage(page);
          });
        })(i);
        dotsBox.appendChild(dot);
      }
    }

    function build() {
      Array.prototype.slice
        .call(track.querySelectorAll(".is-clone"))
        .forEach(function (clone) {
          clone.remove();
        });

      per = readPer();

      for (var i = 0; i < per && i < total; i++) {
        var clone = originals[i].cloneNode(true);
        clone.classList.add("is-clone");
        clone.setAttribute("aria-hidden", "true");
        clone.setAttribute("inert", "");
        track.appendChild(clone);
      }

      measure();
      buildDots();
      jumpTo(0);
      updateDots();
    }

    function unlockSoon() {
      clearTimeout(lockTimer);
      lockTimer = setTimeout(function () {
        locked = false;
      }, 900);
    }

    function moveTo(pos) {
      if (locked) return;
      locked = true;
      position = pos;
      clearTimeout(normalizeTimer);
      track.style.transition = "";
      paint();
      updateDots();
      unlockSoon();

      if (position >= total) {
        normalizeTimer = setTimeout(function () {
          jumpTo(position - total);
          updateDots();
        }, 760);
      }
    }

    function next() {
      if (locked) return;
      if (position >= total - per) {
        moveTo(total);
      } else {
        moveTo(position + per);
      }
    }

    function prev() {
      if (locked) return;
      if (position <= 0) {
        jumpTo(total);
        setTimeout(function () {
          moveTo(total - per);
        }, 70);
      } else {
        moveTo(position - per);
      }
    }

    function goToPage(page) {
      if (locked) return;
      var pages = Math.round(total / per);
      var pos = Math.max(0, Math.min(page, pages - 1)) * per;
      if (pos === position) return;
      if (Math.abs(pos - position) > per) {
        jumpTo(pos);
        updateDots();
      } else {
        moveTo(pos);
      }
    }

    function startAuto() {
      if (reduceMotion || autoTimer) return;
      autoTimer = setInterval(function () {
        if (paused || document.hidden || !inView) return;
        next();
      }, 5200);
    }

    if (nextBtn) nextBtn.addEventListener("click", next);
    if (prevBtn) prevBtn.addEventListener("click", prev);

    if (hoverPause) {
      slider.addEventListener("pointerenter", function () {
        paused = true;
      });
      slider.addEventListener("pointerleave", function () {
        paused = false;
      });
    }

    slider.addEventListener("focusin", function () {
      paused = true;
    });
    slider.addEventListener("focusout", function (event) {
      if (!slider.contains(event.relatedTarget)) paused = false;
    });

    viewport.addEventListener("pointerdown", function (event) {
      pressX = event.clientX;
    });
    viewport.addEventListener("pointerup", function (event) {
      if (pressX === null) return;
      var dx = event.clientX - pressX;
      pressX = null;
      if (Math.abs(dx) < 45) return;
      swiped = true;
      clearTimeout(swipeResetTimer);
      swipeResetTimer = setTimeout(function () {
        swiped = false;
      }, 400);
      if (dx > 0) next();
      else prev();
    });
    viewport.addEventListener("pointercancel", function () {
      pressX = null;
    });
    viewport.addEventListener(
      "click",
      function (event) {
        if (swiped) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true
    );

    slider.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        next();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        prev();
      }
    });

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            inView = entry.isIntersecting;
          });
        },
        { threshold: 0.2 }
      ).observe(slider);
    } else {
      inView = true;
    }

    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (readPer() !== per) {
          build();
        } else {
          if (position >= total) position -= total;
          measure();
          paint();
          updateDots();
        }
      }, 180);
    });

    build();
    startAuto();
  }

  /* ---------- Newsletter ---------- */
  var newsletter = document.getElementById("newsletterForm");
  if (newsletter) {
    var newsEmail = document.getElementById("newsEmail");
    var newsMsg = document.getElementById("nlMsg");

    newsletter.addEventListener("submit", function (event) {
      event.preventDefault();
      var value = (newsEmail.value || "").trim();
      var valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

      if (!valid) {
        if (newsMsg) {
          newsMsg.textContent = "أدخل بريدًا إلكترونيًا صحيحًا.";
          newsMsg.className = "nl-msg error";
        }
        newsEmail.focus();
        return;
      }

      if (newsMsg) {
        newsMsg.textContent = "تم تسجيل بريدك بنجاح، شكرًا لك.";
        newsMsg.className = "nl-msg ok";
      }
      newsletter.reset();
    });
  }
})();
