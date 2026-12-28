# =========================================================
# CAMPUSCONNECT BACKEND CONFIGURATION
# Values are read from the .env file (see .env.example)
# =========================================================

import os
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_FILE = os.path.join(BASE_DIR, ".env")

load_dotenv(ENV_FILE)


class Config:
    """Central configuration for the CampusConnect backend."""

    # -----------------------------------------------------
    # FLASK
    # -----------------------------------------------------
    SECRET_KEY = os.getenv(
        "SECRET_KEY",
        "campusconnect-development-secret-key-please-change-me"
    )

    DEBUG = os.getenv("FLASK_DEBUG", "True").lower() in ("1", "true", "yes")

    # -----------------------------------------------------
    # JWT AUTHENTICATION
    # -----------------------------------------------------
    JWT_SECRET = os.getenv("JWT_SECRET", SECRET_KEY)
    JWT_ALGORITHM = "HS256"
    JWT_EXPIRY_HOURS = int(os.getenv("JWT_EXPIRY_HOURS", "24"))

    # -----------------------------------------------------
    # MYSQL DATABASE
    # Managed MySQL hosts (Aiven, etc.) use a non-default port and
    # require TLS, so all of that is configurable from the env.
    # -----------------------------------------------------
    DB_HOST = os.getenv("DB_HOST", "localhost")
    DB_PORT = int(os.getenv("DB_PORT", "3306"))
    DB_USER = os.getenv("DB_USER", "root")
    DB_PASSWORD = os.getenv("DB_PASSWORD", "")
    DB_NAME = os.getenv("DB_NAME", "campusconnect")

    # Path to the provider's CA certificate (e.g. Aiven's ca.pem).
    # When set, the connection requires TLS and verifies the server.
    DB_SSL_CA = os.getenv("DB_SSL_CA", "").strip()

    # Force TLS on/off. Empty means "decide automatically":
    # on for any host other than localhost/127.0.0.1, off otherwise.
    DB_SSL = os.getenv("DB_SSL", "").strip().lower()

    # The app normally creates its own database on first run.
    # Managed providers give you an existing database, so skip it.
    DB_SKIP_CREATE = os.getenv("DB_SKIP_CREATE", "").strip().lower() in (
        "1", "true", "yes",
    )

    # -----------------------------------------------------
    # CORS
    # Comma-separated list of allowed origins, or "*" for any.
    # -----------------------------------------------------
    CORS_ORIGINS = os.getenv("CORS_ORIGINS", "*")

    # -----------------------------------------------------
    # PASSWORD RESET (EMAIL OTP)
    # A 6-digit code is emailed to the student and is valid for
    # OTP_TTL_MINUTES. Only a hash of the code is stored.
    # -----------------------------------------------------
    OTP_TTL_MINUTES = int(os.getenv("OTP_TTL_MINUTES", "10"))
    OTP_MAX_ATTEMPTS = int(os.getenv("OTP_MAX_ATTEMPTS", "5"))
    OTP_RESEND_SECONDS = int(os.getenv("OTP_RESEND_SECONDS", "60"))

    # When email is not configured, set OTP_DEV_MODE=true to return
    # the code in the API response (local/demo use only). Never enable
    # this on a public deployment: it would let anyone reset any account.
    OTP_DEV_MODE = os.getenv("OTP_DEV_MODE", "false").lower() in (
        "1", "true", "yes",
    )

    # SMTP delivery (works with Gmail app passwords, Brevo, Mailtrap...).
    # SMTP_SECURITY: starttls (port 587) | ssl (port 465) | none.
    SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
    SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER = os.getenv("SMTP_USER", "").strip()
    SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
    SMTP_FROM = os.getenv("SMTP_FROM", "").strip() or SMTP_USER
    SMTP_FROM_NAME = os.getenv("SMTP_FROM_NAME", "CampusConnect")
    SMTP_SECURITY = os.getenv("SMTP_SECURITY", "starttls").strip().lower()
    SMTP_TIMEOUT = int(os.getenv("SMTP_TIMEOUT", "20"))

    # -----------------------------------------------------
    # FORMSUBMIT RELAY (no SMTP account needed)
    # When SMTP is not configured, codes can be relayed through
    # formsubmit.co (the same fallback MediStock uses).
    #
    # FORMSUBMIT_TO is the relay inbox. It must be activated once
    # (FormSubmit emails a confirmation link), and the student's
    # address is added as _cc so the code reaches the real owner.
    # -----------------------------------------------------
    FORMSUBMIT_TO = os.getenv("FORMSUBMIT_TO", "").strip()
    FORMSUBMIT_ORIGIN = os.getenv(
        "FORMSUBMIT_ORIGIN", ""
    ).strip() or "https://campusconnect-p4h4.onrender.com"
    FORMSUBMIT_TIMEOUT = int(os.getenv("FORMSUBMIT_TIMEOUT", "20"))

    # -----------------------------------------------------
    # CHATBOT (NVIDIA NIM, OpenAI-compatible)
    # The key is a SECRET: set it in .env, never in source.
    # -----------------------------------------------------
    NVIDIA_API_KEY = os.getenv("NVIDIA_API_KEY", "").strip()
    # Empty values (a key present but blank in .env / the dashboard) must
    # fall back to the defaults, otherwise the chatbot calls "/chat/completions".
    CHATBOT_BASE_URL = os.getenv(
        "CHATBOT_BASE_URL", ""
    ).strip() or "https://integrate.api.nvidia.com/v1"
    CHATBOT_MODEL = os.getenv(
        "CHATBOT_MODEL", ""
    ).strip() or "openai/gpt-oss-20b"
    CHATBOT_MAX_TOKENS = int(os.getenv("CHATBOT_MAX_TOKENS", "1024"))
    CHATBOT_TEMPERATURE = float(os.getenv("CHATBOT_TEMPERATURE", "0.6"))
    CHATBOT_TIMEOUT = int(os.getenv("CHATBOT_TIMEOUT", "30"))
    # gpt-oss is a reasoning model; "low" keeps replies responsive.
    CHATBOT_REASONING_EFFORT = os.getenv("CHATBOT_REASONING_EFFORT", "low")

    # -----------------------------------------------------
    # ASSIGNMENT SUBMISSIONS
    # Students upload their work as a real file; the size cap is
    # enforced before the file is written to disk.
    # -----------------------------------------------------
    ASSIGNMENT_MAX_UPLOAD_BYTES = int(
        os.getenv("ASSIGNMENT_MAX_UPLOAD_BYTES", str(10 * 1024 * 1024))
    )

    # -----------------------------------------------------
    # VOICE INPUT (speech-to-text)
    # Runs server-side via NVIDIA's hosted speech NIM (gRPC) so the
    # microphone works in every browser. Reuses NVIDIA_API_KEY above.
    # -----------------------------------------------------
    ASR_ENABLED = os.getenv("ASR_ENABLED", "true").lower() in ("1", "true", "yes")

    # NVCF hosted endpoint + the function (model) to call.
    # whisper-large-v3 is the model NVIDIA hosts here; the function-id
    # selects it. See https://build.nvidia.com/openai/whisper-large-v3
    ASR_SERVER = os.getenv("ASR_SERVER", "grpc.nvcf.nvidia.com:443")
    ASR_FUNCTION_ID = os.getenv(
        "ASR_FUNCTION_ID", "b702f636-f60c-4a3d-a6f4-f3568c13bd7d"
    )
    # Optional model override; normally left empty so the function-id
    # (ASR_FUNCTION_ID) chooses the model.
    ASR_MODEL = os.getenv("ASR_MODEL", "")
    ASR_LANGUAGE = os.getenv("ASR_LANGUAGE", "en")
    ASR_TIMEOUT = int(os.getenv("ASR_TIMEOUT", "45"))

    # Largest upload we accept for one clip (bytes). ~8 MB ≈ a few minutes.
    ASR_MAX_BYTES = int(os.getenv("ASR_MAX_BYTES", str(8 * 1024 * 1024)))


class DevelopmentConfig(Config):
    # Respect FLASK_DEBUG so the auto-reloader can be switched off.
    DEBUG = Config.DEBUG


class ProductionConfig(Config):
    DEBUG = False


def get_config():
    """Return the config class based on the FLASK_ENV variable."""

    env = os.getenv("FLASK_ENV", "development").lower()

    if env == "production":
        # Refuse to start in production with the insecure defaults.
        missing = [
            key
            for key in ("SECRET_KEY", "JWT_SECRET")
            if not os.getenv(key)
        ]

        if missing:
            raise RuntimeError(
                "Missing required production environment variable(s): "
                + ", ".join(missing)
            )

        return ProductionConfig

    return DevelopmentConfig
