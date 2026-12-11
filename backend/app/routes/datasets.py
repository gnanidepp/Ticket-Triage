from typing import Optional
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from app.auth import require_auth_if_enabled
from app.data.datasets import EVALUATION_DATASET, SAMPLE_TICKETS
from app.rate_limit import general_limiter
from app.services.security_service import escape_csv_cell

router = APIRouter(
    prefix="/api/datasets",
    tags=["datasets"],
    dependencies=[Depends(general_limiter.check), Depends(require_auth_if_enabled)],
)


@router.get("/sample")
def get_sample_dataset(format: Optional[str] = Query(default=None)):
    if format == "csv":
        header = "ticket_id,subject,body"
        lines = [
            ",".join(
                escape_csv_cell(v) for v in (t["ticket_id"], t["subject"], t["body"])
            )
            for t in SAMPLE_TICKETS
        ]
        csv_body = "\n".join([header, *lines])
        return Response(
            content=csv_body,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="sample-support-tickets-40.csv"'
            },
        )
    return {"dataset": "sample", "count": len(SAMPLE_TICKETS), "tickets": SAMPLE_TICKETS}


@router.get("/evaluation")
def get_evaluation_dataset():
    return {
        "dataset": "evaluation",
        "count": len(EVALUATION_DATASET),
        "tickets": EVALUATION_DATASET,
    }
