from fastapi import APIRouter, HTTPException

from app.data.loader import get_company, load_companies
from app.schemas.company import CompanyListItem, CompanyOut

router = APIRouter(prefix="/companies", tags=["companies"])


@router.get("", response_model=list[CompanyListItem])
async def list_companies():
    data = load_companies()
    return [
        CompanyListItem(
            id=c["id"],
            name=c["name"],
            logo_url=c["logo_url"],
            focus_areas=c["focus_areas"],
            available_levels=list(c["levels"].keys()),
        )
        for c in data["companies"]
    ]


@router.get("/{company_id}", response_model=CompanyOut)
async def get_company_detail(company_id: str):
    company = get_company(company_id)
    if not company:
        raise HTTPException(status_code=404, detail=f"Company '{company_id}' not found")
    return CompanyOut(**company)
