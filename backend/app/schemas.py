from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, model_validator

CategoryLiteral = Literal["Billing", "Bug Report", "Account", "Other"]
PriorityLiteral = Literal["P1", "P2", "P3", "P4"]
SentimentLiteral = Literal["Positive", "Neutral", "Frustrated"]
TeamLiteral = Literal["Payments Team", "Technical Support", "Account Support", "General Support"]

CATEGORY_TO_TEAM: dict[str, str] = {
    "Billing": "Payments Team",
    "Bug Report": "Technical Support",
    "Account": "Account Support",
    "Other": "General Support",
}


class TicketInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    ticket_id: Optional[str] = Field(
        default=None,
        min_length=1,
        max_length=64,
        pattern=r"^[a-zA-Z0-9_-]+$",
    )
    subject: str = Field(..., min_length=1, max_length=200)
    body: str = Field(..., min_length=1, max_length=2000)


class ModelTriageOutput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    category: CategoryLiteral
    priority: PriorityLiteral
    sentiment: SentimentLiteral
    team: TeamLiteral
    reply: str = Field(..., min_length=10, max_length=1500)
    requires_review: bool
    review_reason: Optional[str] = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def validate_team_routing(self) -> "ModelTriageOutput":
        expected = CATEGORY_TO_TEAM[self.category]
        if self.team != expected:
            raise ValueError(
                f"Invalid team '{self.team}' for category '{self.category}'. Expected '{expected}'."
            )
        return self


class TicketUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    category: Optional[CategoryLiteral] = None
    priority: Optional[PriorityLiteral] = None
    sentiment: Optional[SentimentLiteral] = None
    team: Optional[TeamLiteral] = None
    reply: Optional[str] = Field(default=None, min_length=1, max_length=1500)
    requires_review: Optional[bool] = None
    review_reason: Optional[str] = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def validate_at_least_one_field(self) -> "TicketUpdate":
        if not self.model_fields_set:
            raise ValueError("At least one field must be provided for update")
        return self


class TicketRecord(BaseModel):
    ticket_id: str
    subject: str
    body: str
    category: CategoryLiteral
    priority: PriorityLiteral
    sentiment: SentimentLiteral
    team: TeamLiteral
    reply: str
    requires_review: bool
    review_reason: Optional[str]
    manually_corrected: bool
    security_flags: list[str]
    created_at: str
    updated_at: str


class ColumnMapping(BaseModel):
    model_config = ConfigDict(extra="ignore")

    ticket_id: Optional[str] = None
    subject: Optional[str] = None
    body: Optional[str] = None


class BatchCsvRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    csv_text: str = Field(..., min_length=1)
    column_mapping: Optional[ColumnMapping] = None


class SettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_retention_days: Optional[int] = Field(default=None, ge=1, le=3650)


class SecurityRunRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    mode: Literal["deterministic", "live"] = "deterministic"


class EvaluationRunRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    sample_limit: int = Field(default=20, ge=1, le=20)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    passcode: str = ""
