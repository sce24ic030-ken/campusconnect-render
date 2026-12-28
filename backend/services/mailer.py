# =========================================================
# CAMPUSCONNECT — EMAIL DELIVERY
#
# Sends the password-reset OTP. Two delivery paths:
#
#   1. SMTP (preferred) — any provider that speaks SMTP:
#      Gmail app passwords, Brevo, Mailtrap, SendGrid SMTP...
#
#   2. FormSubmit relay (fallback, no SMTP account needed) —
#      the same approach MediStock uses. formsubmit.co forwards
#      the message to a relay inbox and copies the student's
#      address via _cc, so the code still reaches the real owner.
#      The relay inbox must be activated once by clicking the
#      confirmation link FormSubmit sends on the first submission.
#
# Configuration (see .env.example):
#   SMTP_HOST       smtp.gmail.com
#   SMTP_PORT       587
#   SMTP_USER       you@gmail.com
#   SMTP_PASSWORD   app password (NOT the normal account password)
#   SMTP_FROM       defaults to SMTP_USER
#   SMTP_FROM_NAME  CampusConnect
#   SMTP_SECURITY   starttls | ssl | none
#
#   FORMSUBMIT_TO       relay inbox to activate (e.g. you@gmail.com)
#   FORMSUBMIT_ORIGIN   public site URL sent as Origin/Referer
#   FORMSUBMIT_TIMEOUT  HTTP timeout in seconds (default 20)
#
# SMTP wins when both are configured. When neither is configured the
# auth route either falls back to OTP_DEV_MODE or refuses the request.
# =========================================================

import json
import smtplib
import ssl
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr

from flask import current_app


class MailerNotConfigured(RuntimeError):
    """Raised when no delivery method has been configured."""


class MailerError(RuntimeError):
    """Raised when delivery fails."""


# =========================================================
# WHICH DELIVERY PATH TO USE
# =========================================================

def smtp_configured():
    return bool(current_app.config.get("SMTP_HOST"))


def formsubmit_configured():
    return bool(current_app.config.get("FORMSUBMIT_TO", "").strip())


def delivery_method():
    """Return "smtp", "formsubmit", or None when nothing is set up."""

    if smtp_configured():
        return "smtp"

    if formsubmit_configured():
        return "formsubmit"

    return None


# =========================================================
# SMTP DELIVERY
# =========================================================

def _settings():
    config = current_app.config

    host = config.get("SMTP_HOST", "").strip()

    if not host:
        raise MailerNotConfigured(
            "SMTP_HOST is not set, so no email can be sent."
        )

    user = config.get("SMTP_USER", "")
    sender = config.get("SMTP_FROM", "") or user

    if not sender:
        raise MailerNotConfigured(
            "SMTP_FROM (or SMTP_USER) must be set to send email."
        )

    return {
        "host": host,
        "port": int(config.get("SMTP_PORT", 587)),
        "user": user,
        "password": config.get("SMTP_PASSWORD", ""),
        "sender": sender,
        "sender_name": config.get("SMTP_FROM_NAME", "CampusConnect"),
        "security": config.get("SMTP_SECURITY", "starttls"),
        "timeout": int(config.get("SMTP_TIMEOUT", 20)),
    }


def _build_message(settings, to_email, subject, text_body, html_body):
    message = EmailMessage()

    message["Subject"] = subject
    message["From"] = formataddr(
        (settings["sender_name"], settings["sender"])
    )
    message["To"] = to_email

    message.set_content(text_body)
    message.add_alternative(html_body, subtype="html")

    return message


def _send(message):
    settings = _settings()

    security = settings["security"]

    try:
        if security == "ssl":
            context = ssl.create_default_context()
            server = smtplib.SMTP_SSL(
                settings["host"],
                settings["port"],
                timeout=settings["timeout"],
                context=context,
            )
        else:
            server = smtplib.SMTP(
                settings["host"],
                settings["port"],
                timeout=settings["timeout"],
            )

        with server:
            server.ehlo()

            if security == "starttls":
                server.starttls(context=ssl.create_default_context())
                server.ehlo()

            if settings["user"]:
                server.login(settings["user"], settings["password"])

            server.send_message(message)

    except MailerNotConfigured:
        raise

    except (smtplib.SMTPException, OSError) as exc:
        raise MailerError(str(exc)) from exc


# =========================================================
# FORMSUBMIT RELAY (no SMTP account)
# =========================================================

def _formsubmit(to_email, subject, text_body):
    """POST the message to formsubmit.co/ajax/<relay inbox>.

    The relay inbox receives the message and the student's address is
    added as _cc, which is how MediStock reaches real accounts without
    an SMTP account. Raises MailerNotConfigured/MailerError.
    """

    config = current_app.config

    relay = (config.get("FORMSUBMIT_TO") or "").strip()

    if not relay:
        raise MailerNotConfigured(
            "FORMSUBMIT_TO is not set, so no email can be sent."
        )

    origin = (
        (config.get("FORMSUBMIT_ORIGIN") or "").strip()
        or "https://campusconnect-p4h4.onrender.com"
    ).rstrip("/")

    payload = {
        "email": to_email,
        "name": "CampusConnect",
        "message": text_body,
        "_subject": subject,
        "_replyto": to_email,
        "_captcha": "false",
        "_template": "table",
    }

    # The relay inbox always gets a copy; the student gets one too.
    if to_email.strip().lower() != relay.lower():
        payload["_cc"] = to_email

    endpoint = "https://formsubmit.co/ajax/" + urllib.parse.quote(
        relay, safe="@"
    )

    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 Chrome/124 Safari/537.36"
            ),
            "Origin": origin,
            "Referer": origin + "/",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(
            request, timeout=int(config.get("FORMSUBMIT_TIMEOUT", 20))
        ) as response:
            raw = response.read().decode("utf-8", "replace")

    except (urllib.error.HTTPError, urllib.error.URLError, OSError) as exc:
        raise MailerError(str(exc)) from exc

    try:
        result = json.loads(raw) if raw else {}
    except ValueError as exc:
        raise MailerError(
            "FormSubmit returned an unexpected response: "
            + raw[:200]
        ) from exc

    if str(result.get("success", "")).lower() == "false":
        raise MailerError(
            result.get("message") or "FormSubmit rejected the message"
        )

    return True


# =========================================================
# MESSAGE BODIES
# =========================================================

def _otp_bodies(name, otp, minutes):

    safe_name = (name or "there").strip() or "there"

    text_body = (
        "Hi {name},\n\n"
        "Your CampusConnect password reset code is:\n\n"
        "    {otp}\n\n"
        "It expires in {minutes} minutes and can be used once.\n"
        "If you did not ask to reset your password, you can ignore this "
        "email — your current password still works.\n\n"
        "— CampusConnect"
    ).format(name=safe_name, otp=otp, minutes=minutes)

    html_body = """\
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f2f5ff;
               font-family:Inter,Arial,sans-serif;color:#142653;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0"
               cellspacing="0" style="max-width:460px;background:#ffffff;
               border-radius:18px;padding:32px;
               box-shadow:0 12px 32px rgba(40,60,130,.12);">
          <tr><td style="font-size:20px;font-weight:800;">
            Campus<span style="color:#6045e8;">Connect</span>
          </td></tr>
          <tr><td style="padding-top:18px;font-size:14px;">
            Hi {name},
          </td></tr>
          <tr><td style="padding-top:8px;font-size:14px;color:#4c5b7d;">
            Use this code to reset your password. It expires in
            <strong>{minutes} minutes</strong>.
          </td></tr>
          <tr><td align="center" style="padding:24px 0;">
            <div style="display:inline-block;letter-spacing:10px;
                 font-size:30px;font-weight:800;color:#3b2bb3;
                 background:#f1eeff;border-radius:12px;
                 padding:14px 20px 14px 30px;">{otp}</div>
          </td></tr>
          <tr><td style="font-size:12px;color:#7c88a5;line-height:1.6;">
            If you didn't request this, ignore this email — your current
            password still works. Someone may have typed your address by
            mistake.
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>
""".format(name=safe_name, otp=otp, minutes=minutes)

    return text_body, html_body


def _test_bodies():

    text_body = (
        "This is a test email from CampusConnect.\n\n"
        "If you can read this, email delivery is configured correctly "
        "and password-reset codes will reach your inbox.\n\n"
        "— CampusConnect"
    )

    html_body = """\
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f2f5ff;
               font-family:Inter,Arial,sans-serif;color:#142653;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0"
               cellspacing="0" style="max-width:460px;background:#ffffff;
               border-radius:18px;padding:32px;
               box-shadow:0 12px 32px rgba(40,60,130,.12);">
          <tr><td style="font-size:20px;font-weight:800;">
            Campus<span style="color:#6045e8;">Connect</span>
          </td></tr>
          <tr><td style="padding-top:18px;font-size:14px;">
            Email delivery is working.
          </td></tr>
          <tr><td style="padding-top:8px;font-size:14px;color:#4c5b7d;">
            Password-reset codes will now be delivered to the email
            address stored on the account.
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>
"""

    return text_body, html_body


# =========================================================
# PUBLIC API
# =========================================================

def send_otp_email(to_email, name, otp, minutes):
    """Send the code over SMTP. Raises MailerNotConfigured/MailerError."""

    text_body, html_body = _otp_bodies(name, otp, minutes)

    message = _build_message(
        _settings(),
        to_email,
        "Your CampusConnect password reset code",
        text_body,
        html_body,
    )

    _send(message)


def send_otp_email_formsubmit(to_email, name, otp, minutes):
    """Send the code through the FormSubmit relay."""

    text_body, _html_body = _otp_bodies(name, otp, minutes)

    _formsubmit(
        to_email,
        "Your CampusConnect password reset code",
        text_body,
    )


def send_otp_email_via(to_email, name, otp, minutes):
    """Send the code with whichever delivery path is configured."""

    method = delivery_method()

    if method == "smtp":
        send_otp_email(to_email, name, otp, minutes)
        return "smtp"

    if method == "formsubmit":
        send_otp_email_formsubmit(to_email, name, otp, minutes)
        return "formsubmit"

    raise MailerNotConfigured(
        "Set SMTP_HOST or FORMSUBMIT_TO to send email."
    )


def send_test_email(to_email):
    """Send a delivery check with whichever path is configured."""

    text_body, html_body = _test_bodies()

    method = delivery_method()

    if method == "smtp":
        message = _build_message(
            _settings(),
            to_email,
            "CampusConnect email test",
            text_body,
            html_body,
        )
        _send(message)
        return "smtp"

    if method == "formsubmit":
        _formsubmit(
            to_email,
            "CampusConnect email test",
            text_body,
        )
        return "formsubmit"

    raise MailerNotConfigured(
        "Set SMTP_HOST or FORMSUBMIT_TO to send email."
    )
