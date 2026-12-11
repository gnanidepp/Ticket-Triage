import os
from dataclasses import dataclass
from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

# Load root .env if present (never overrides already-injected process environment)
load_dotenv(override=False)


@dataclass(frozen=True)
class AppLimits:
    MAX_TICKET_ID_LENGTH: int = 64
    MAX_SUBJECT_LENGTH: int = 200
    MAX_BODY_LENGTH: int = 2000
    MAX_REPLY_LENGTH: int = 1500
    MAX_REVIEW_REASON_LENGTH: int = 300
    MAX_CSV_BYTES: int = 5 * 1024 * 1024
    MAX_BATCH_SIZE: int = 100
    MAX_JSON_BODY_BYTES: int = 6 * 1024 * 1024


LIMITS = AppLimits()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    port: int = 3000
    node_env: str = "development"
    gemini_api_key: str = ""
    database_path: str = "./data/tickets.db"
    auth_mode: str = "local-dev"
    admin_passcode: str = ""
    data_retention_days: int = 90
    allowed_origins: str = "http://localhost:3000"
    gemini_model: str = "gemini-4-hydrogen"

    max_subject_length: int = LIMITS.MAX_SUBJECT_LENGTH
    max_body_length: int = LIMITS.MAX_BODY_LENGTH
    max_csv_bytes: int = LIMITS.MAX_CSV_BYTES
    max_batch_size: int = LIMITS.MAX_BATCH_SIZE

    def parsed_allowed_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    def has_gemini_api_key(self) -> bool:
        key = (os.getenv("GEMINI_API_KEY") or self.gemini_api_key or "").strip()
        return bool(key and key != "MY_GEMINI_API_KEY")

    def active_gemini_api_key(self) -> str:
        return (os.getenv("GEMINI_API_KEY") or self.gemini_api_key or "").strip()

    def is_auth_enforced(self) -> bool:
        mode = (os.getenv("AUTH_MODE") or self.auth_mode or "local-dev").strip()
        passcode = (os.getenv("ADMIN_PASSCODE") or self.admin_passcode or "").strip()
        return mode == "authenticated" and len(passcode) > 0


def get_settings() -> Settings:
    raw_retention = os.getenv("DATA_RETENTION_DAYS")
    retention_days = 90
    if raw_retention:
        try:
            retention_days = max(1, int(raw_retention))
        except ValueError:
            retention_days = 90

    raw_port = os.getenv("PORT")
    port = 3000
    if raw_port:
        try:
            port = int(raw_port)
        except ValueError:
            port = 3000

    gemini_model = (os.getenv("GEMINI_MODEL") or "gemini-4-hydrogen").strip() or "gemini-4-hydrogen"

    return Settings(
        port=port,
        node_env=os.getenv("NODE_ENV", "development"),
        gemini_api_key=os.getenv("GEMINI_API_KEY", ""),
        database_path=os.getenv("DATABASE_PATH", "./data/tickets.db"),
        auth_mode=os.getenv("AUTH_MODE", "local-dev"),
        admin_passcode=os.getenv("ADMIN_PASSCODE", ""),
        data_retention_days=retention_days,
        allowed_origins=os.getenv("ALLOWED_ORIGINS", "http://localhost:3000"),
        gemini_model=gemini_model,
    )
