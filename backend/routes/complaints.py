# =========================================================
# COMPLAINTS ROUTES
# =========================================================

from flask import Blueprint, request
import mysql.connector

from database.db import query_all, query_one, execute
from utils.helpers import success, error, get_json
from utils.security import token_required, admin_required
from utils.validators import one_of, to_int

complaints_bp = Blueprint(
    "complaints",
    __name__,
    url_prefix="/api/complaints"
)

STATUSES = ("Pending", "In Progress", "Resolved", "Rejected")

PRIORITIES = ("Low", "Medium", "High")

COMPLAINT_SELECT = (
    "SELECT c.id, c.user_id, u.name AS student_name, c.subject, "
    "c.description, c.category, c.location, c.priority, "
    "c.status, c.response, c.created_at "
    "FROM complaints c LEFT JOIN users u ON c.user_id = u.id"
)


# =========================================================
# LIST COMPLAINTS (own, or all for admins)
# =========================================================

@complaints_bp.route("", methods=["GET"])
@token_required
def list_complaints():

    status = request.args.get("status")
    user_id = to_int(request.args.get("user_id"))

    query = COMPLAINT_SELECT
    params = []

    show_all = request.args.get("all") in ("1", "true", "True")

    if request.user_role == "admin" and (show_all or user_id):
        query += " WHERE 1=1"

        if user_id:
            query += " AND c.user_id = %s"
            params.append(user_id)
    else:
        query += " WHERE c.user_id = %s"
        params.append(request.user_id)

    if status:
        query += " AND c.status = %s"
        params.append(status)

    query += " ORDER BY c.created_at DESC, c.id DESC"

    try:
        rows = query_all(query, tuple(params))
        return success(rows)

    except mysql.connector.Error as exc:
        return error("Could not load complaints", 500, details=str(exc))


# =========================================================
# GET ONE COMPLAINT
# =========================================================

@complaints_bp.route("/<int:complaint_id>", methods=["GET"])
@token_required
def get_complaint(complaint_id):

    try:
        row = query_one(COMPLAINT_SELECT + " WHERE c.id = %s", (complaint_id,))

        if not row:
            return error("Complaint not found", 404)

        if row["user_id"] != request.user_id and request.user_role != "admin":
            return error("Not allowed to view this complaint", 403)

        return success(row)

    except mysql.connector.Error as exc:
        return error("Could not load complaint", 500, details=str(exc))


# =========================================================
# SUBMIT A COMPLAINT
# =========================================================

@complaints_bp.route("", methods=["POST"])
@token_required
def create_complaint():

    data = get_json()

    subject = (data.get("subject") or "").strip()
    description = (data.get("description") or "").strip()

    if not subject or not description:
        return error("subject and description are required", 400)

    category = (data.get("category") or "").strip() or "Other"
    location = (data.get("location") or "").strip()
    priority = (data.get("priority") or "").strip() or "Medium"

    if not one_of(priority, PRIORITIES):
        return error("priority must be Low, Medium or High", 400)

    # Only an administrator may open a complaint in a non-default state.
    status = "Pending"

    if request.user_role == "admin" and str(data.get("status") or "").strip():
        if not one_of(data["status"], STATUSES):
            return error(
                "status must be Pending, In Progress, Resolved or Rejected", 400
            )
        status = data["status"]

    target_user = request.user_id

    if request.user_role == "admin":
        requested_user = to_int(data.get("user_id"))

        if requested_user:
            if not query_one("SELECT id FROM users WHERE id = %s", (requested_user,)):
                return error("Student not found", 404)
            target_user = requested_user

    try:
        new_id = execute(
            "INSERT INTO complaints "
            "(user_id, subject, description, category, location, priority, status) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (
                target_user,
                subject,
                description,
                category,
                location or None,
                priority,
                status
            ),
            return_id=True
        )

        row = query_one(COMPLAINT_SELECT + " WHERE c.id = %s", (new_id,))

        return success(row, message="Complaint submitted", status=201)

    except mysql.connector.Error as exc:
        return error("Could not submit complaint", 500, details=str(exc))


# =========================================================
# RESPOND TO A COMPLAINT (admin)
# =========================================================

@complaints_bp.route("/<int:complaint_id>", methods=["PUT"])
@admin_required
def respond_to_complaint(complaint_id):

    if not query_one("SELECT id FROM complaints WHERE id = %s", (complaint_id,)):
        return error("Complaint not found", 404)

    data = get_json()

    fields = {}

    for key in ("subject", "description"):
        if key in data:
            value = (data.get(key) or "").strip()
            if not value:
                return error(key + " cannot be empty", 400)
            fields[key] = value

    if "user_id" in data:
        new_user = to_int(data["user_id"])
        if not new_user:
            return error("user_id must be a number", 400)
        if not query_one("SELECT id FROM users WHERE id = %s", (new_user,)):
            return error("Student not found", 404)
        fields["user_id"] = new_user

    if "status" in data and str(data.get("status") or "").strip():
        if not one_of(data["status"], STATUSES):
            return error(
                "status must be Pending, In Progress, Resolved or Rejected", 400
            )
        fields["status"] = data["status"]

    if "response" in data:
        fields["response"] = data["response"]

    if "category" in data:
        fields["category"] = (data.get("category") or "").strip() or "Other"

    if "location" in data:
        fields["location"] = (data.get("location") or "").strip() or None

    if "priority" in data and str(data.get("priority") or "").strip():
        if not one_of(data["priority"], PRIORITIES):
            return error("priority must be Low, Medium or High", 400)
        fields["priority"] = data["priority"]

    if not fields:
        return error("No valid fields to update", 400)

    set_clause = ", ".join(f"{key} = %s" for key in fields)

    try:
        execute(
            f"UPDATE complaints SET {set_clause} WHERE id = %s",
            (*fields.values(), complaint_id)
        )

        row = query_one(COMPLAINT_SELECT + " WHERE c.id = %s", (complaint_id,))

        return success(row, message="Complaint updated")

    except mysql.connector.Error as exc:
        return error("Could not update complaint", 500, details=str(exc))


# =========================================================
# DELETE A COMPLAINT (admin)
# =========================================================

@complaints_bp.route("/<int:complaint_id>", methods=["DELETE"])
@admin_required
def delete_complaint(complaint_id):

    if not query_one("SELECT id FROM complaints WHERE id = %s", (complaint_id,)):
        return error("Complaint not found", 404)

    try:
        execute("DELETE FROM complaints WHERE id = %s", (complaint_id,))
        return success(message="Complaint deleted")

    except mysql.connector.Error as exc:
        return error("Could not delete complaint", 500, details=str(exc))
