"""Issues and requests.
Owner raises a help request -> technician who created the owner responds -> if he cannot solve it he
escalates it -> supporter handles it. A technician can also raise a request to a supporter directly
(user, device ID, problem)."""
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import Page, current_user, get_visible_controller, page_params, paginate, require_roles
from ..models import Issue, IssueNote, User, utcnow
from ..schemas import IssueCreate, IssueOut, IssueUpdate, NoteIn

router = APIRouter(prefix="/issues", tags=["issues"])

# Status changes each role may make
ALLOWED_STATUS = {
    "owner": {"resolved"},  # owner can close his own issue
    "technician": {"in_progress", "escalated", "resolved"},
    "supporter": {"in_progress", "resolved", "open"},
    "developer": {"open", "in_progress", "escalated", "resolved"},
    "admin": {"open", "in_progress", "escalated", "resolved"},
}


def _visible_issues_query(user: User):
    q = select(Issue).options(selectinload(Issue.notes))
    if user.role == "owner":
        q = q.where(Issue.owner_id == user.id)
    elif user.role == "technician":
        my_owner_ids = select(User.id).where(User.created_by_id == user.id)
        q = q.where(Issue.owner_id.in_(my_owner_ids))
    return q  # supporter and developer see all


def _get_issue(db: Session, user: User, issue_id: int) -> Issue:
    issue = db.scalars(_visible_issues_query(user).where(Issue.id == issue_id)).first()
    if issue is None:
        raise HTTPException(404, "Issue not found")
    return issue


@router.get("", response_model=list[IssueOut])
def list_issues(response: Response, status: str | None = None, page: Page = Depends(page_params()),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = _visible_issues_query(user)
    if status:
        q = q.where(Issue.status == status)
    return paginate(db, q.order_by(Issue.id.desc()), page, response)


@router.post("", response_model=IssueOut, status_code=201)
def raise_issue(
    body: IssueCreate, user: User = Depends(require_roles("owner", "technician", admin=False)), db: Session = Depends(get_db),
):
    controller_id = None
    if body.controller_id:
        controller_id = get_visible_controller(db, user, body.controller_id.upper()).device_id
    if user.role == "owner":
        issue = Issue(
            owner_id=user.id, controller_id=controller_id, title=body.title,
            description=body.description, technician_id=user.created_by_id, raised_by_role="owner",
        )
    else:
        owner = db.get(User, body.owner_id) if body.owner_id else None
        if owner is None or owner.role != "owner" or owner.created_by_id != user.id:
            raise HTTPException(400, "Choose one of your owners for this request")
        issue = Issue(
            owner_id=owner.id, controller_id=controller_id, title=body.title, description=body.description,
            technician_id=user.id, raised_by_role="technician", status="escalated", escalated_at=utcnow(),
        )
    db.add(issue)
    db.commit()
    return _get_issue(db, user, issue.id)


@router.patch("/{issue_id}", response_model=IssueOut)
def change_status(issue_id: int, body: IssueUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    issue = _get_issue(db, user, issue_id)
    if body.status not in ALLOWED_STATUS[user.role]:
        raise HTTPException(403, f"A {user.role} cannot set status '{body.status}'")
    issue.status = body.status
    if body.status == "escalated" and issue.escalated_at is None:
        issue.escalated_at = utcnow()
    issue.resolved_at = utcnow() if body.status == "resolved" else None
    if user.role == "supporter":
        issue.supporter_id = user.id
    issue.updated_at = utcnow()
    db.commit()
    return _get_issue(db, user, issue_id)


@router.post("/{issue_id}/notes", response_model=IssueOut, status_code=201)
def add_note(issue_id: int, body: NoteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    issue = _get_issue(db, user, issue_id)
    db.add(IssueNote(issue_id=issue.id, author_id=user.id, author_role=user.role, text=body.text))
    issue.updated_at = utcnow()
    db.commit()
    db.expire(issue)
    return _get_issue(db, user, issue_id)


@router.delete("/{issue_id}", status_code=204)
def delete_issue(issue_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Delete a request and its replies: owners their own, technicians their users', supporters and developers any."""
    issue = _get_issue(db, user, issue_id)
    db.delete(issue)
    db.commit()
