# =========================================================
# FEEDBACK ROUTES
# =========================================================

from flask import Blueprint, request
import mysql.connector

from database.db import query_all, query_one, execute
from utils.helpers import success, error, get_json
from utils.security import token_required, admin_required
from utils.validators import to_int

feedback_bp = Blueprint(
    "feedback",
    __name__,
    url_prefix="/api/feedback"
)

FEEDBACK_SELECT = (
    "SELECT f.id, f.user_id, u.name AS student_name, f.rating, "
    "f.message, f.created_at "
    "FROM feedback f LEFT JOIN users u ON f.user_id = u.id"
)


# =========================================================
# SUBMIT FEEDBACK
# =========================================================

@feedback_bp.route("", methods=["POST"])
@token_required
def create_feedback():

    data = get_json()

    rating = to_int(data.get("rating"))

    if rating is None or rating < 1 or rating > 5:
        return error("rating must be an integer between 1 and 5", 400)

    target_user = request.user_id

    if request.user_role == "admin":
        requested_user = to_int(data.get("user_id"))

        if requested_user:
            if not query_one("SELECT id FROM users WHERE id = %s", (requested_user,)):
                return error("Student not found", 404)
            target_user = requested_user

    try:
        new_id = execute(
            "INSERT INTO feedback (user_id, rating, message) "
            "VALUES (%s, %s, %s)",
            (target_user, rating, data.get("message")),
            return_id=True
        )

        row = query_one(FEEDBACK_SELECT + " WHERE f.id = %s", (new_id,))

        return success(row, message="Thank you for your feedback", status=201)

    except mysql.connector.Error as exc:
        return error("Could not submit feedback", 500, details=str(exc))


# =========================================================
# LIST MY FEEDBACK
# =========================================================

@feedback_bp.route("", methods=["GET"])
@token_required
def list_my_feedback():

    user_id = to_int(request.args.get("user_id"))
    show_all = request.args.get("all") in ("1", "true", "True")

    try:
        if request.user_role == "admin" and (show_all or user_id):
            query = FEEDBACK_SELECT + " WHERE 1=1"
            params = []

            if user_id:
                query += " AND f.user_id = %s"
                params.append(user_id)

            query += " ORDER BY f.created_at DESC, f.id DESC"

            rows = query_all(query, tuple(params))
        else:
            rows = query_all(
                FEEDBACK_SELECT + " WHERE f.user_id = %s ORDER BY f.created_at DESC",
                (request.user_id,)
            )

        return success(rows)

    except mysql.connector.Error as exc:
        return error("Could not load feedback", 500, details=str(exc))


# =========================================================
# LIST ALL FEEDBACK (admin)
# =========================================================

@feedback_bp.route("/all", methods=["GET"])
@admin_required
def list_all_feedback():

    user_id = to_int(request.args.get("user_id"))

    query = FEEDBACK_SELECT + " WHERE 1=1"
    params = []

    if user_id:
        query += " AND f.user_id = %s"
        params.append(user_id)

    query += " ORDER BY f.created_at DESC, f.id DESC"

    try:
        rows = query_all(query, tuple(params))

        return success(rows)

    except mysql.connector.Error as exc:
        return error("Could not load feedback", 500, details=str(exc))


# =========================================================
# UPDATE FEEDBACK (admin)
# =========================================================

@feedback_bp.route("/<int:feedback_id>", methods=["PUT"])
@admin_required
def update_feedback(feedback_id):

    existing = query_one("SELECT id FROM feedback WHERE id = %s", (feedback_id,))

    if not existing:
        return error("Feedback not found", 404)

    data = get_json()

    fields = {}

    if "rating" in data:
        rating = to_int(data["rating"])
        if rating is None or rating < 1 or rating > 5:
            return error("rating must be an integer between 1 and 5", 400)
        fields["rating"] = rating

    if "message" in data:
        fields["message"] = data["message"]

    if "user_id" in data:
        new_user = to_int(data["user_id"])
        if not new_user:
            return error("user_id must be a number", 400)
        if not query_one("SELECT id FROM users WHERE id = %s", (new_user,)):
            return error("Student not found", 404)
        fields["user_id"] = new_user

    if not fields:
        return error("No valid fields to update", 400)

    set_clause = ", ".join(f"{key} = %s" for key in fields)

    try:
        execute(
            f"UPDATE feedback SET {set_clause} WHERE id = %s",
            (*fields.values(), feedback_id)
        )

        row = query_one(FEEDBACK_SELECT + " WHERE f.id = %s", (feedback_id,))

        return success(row, message="Feedback updated")

    except mysql.connector.Error as exc:
        return error("Could not update feedback", 500, details=str(exc))


# =========================================================
# DELETE FEEDBACK (admin)
# =========================================================

@feedback_bp.route("/<int:feedback_id>", methods=["DELETE"])
@admin_required
def delete_feedback(feedback_id):

    if not query_one("SELECT id FROM feedback WHERE id = %s", (feedback_id,)):
        return error("Feedback not found", 404)

    try:
        execute("DELETE FROM feedback WHERE id = %s", (feedback_id,))
        return success(message="Feedback deleted")

    except mysql.connector.Error as exc:
        return error("Could not delete feedback", 500, details=str(exc))


# =========================================================
# FEEDBACK SUMMARY (admin)
# =========================================================

@feedback_bp.route("/summary", methods=["GET"])
@admin_required
def feedback_summary():

    try:
        summary = query_one(
            "SELECT COUNT(*) AS total, ROUND(AVG(rating), 2) AS average_rating "
            "FROM feedback"
        )

        recent = query_all(
            FEEDBACK_SELECT + " ORDER BY f.created_at DESC, f.id DESC LIMIT 20"
        )

        return success({
            "total": summary["total"],
            "average_rating": summary["average_rating"],
            "recent": recent
        })

    except mysql.connector.Error as exc:
        return error("Could not build feedback summary", 500, details=str(exc))
