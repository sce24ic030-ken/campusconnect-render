/* =========================================================
   admin-complaints.js — Complaints manager for the admin
   console.

   Load AFTER js/cc-session.js. The console's #complaints view
   lists every student complaint and lets an administrator
   edit or delete it. Reads and writes go through
   /api/complaints (admin only for edit/delete).
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    if (!CC) { return; }

    var CATEGORIES = ["Academic", "Infrastructure", "Technology",
                      "Facilities", "Administration", "Transport",
                      "Hostel", "Other"];

    var PRIORITIES = ["Low", "Medium", "High"];

    var STATUSES = ["Pending", "In Progress", "Resolved", "Rejected"];

    function $(id) { return document.getElementById(id); }

    function esc(value) { return CC.escapeHtml(value); }

    function text(value, fallback) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        return v || (fallback || "—");
    }

    function truncate(value, length) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        if (v.length <= length) { return v || "—"; }
        return v.slice(0, length - 1) + "…";
    }

    /* MySQL dates arrive as "2026-11-04", "2026-11-04T00:00:00" or an
       RFC string depending on the driver. Only the date part matters. */
    function isoDate(value) {
        if (!value) { return ""; }
        var match = String(value).match(/(\d{4}-\d{2}-\d{2})/);
        if (match) { return match[1]; }
        var parsed = new Date(String(value));
        if (isNaN(parsed.getTime())) { return ""; }
        var month = String(parsed.getMonth() + 1);
        var day = String(parsed.getDate());
        if (month.length < 2) { month = "0" + month; }
        if (day.length < 2) { day = "0" + day; }
        return parsed.getFullYear() + "-" + month + "-" + day;
    }

    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    function prettyDate(value) {
        var iso = isoDate(value);
        if (!iso) { return "—"; }
        var parts = iso.split("-");
        return Number(parts[2]) + " " + (MONTHS[Number(parts[1]) - 1] || parts[1]) +
            " " + parts[0];
    }

    function toast(message, kind) {
        var box = $("adminToasts");
        if (!box) { return; }

        var el = document.createElement("div");
        el.className = "admin-toast" + (kind ? " " + kind : "");
        el.textContent = message;
        box.appendChild(el);

        setTimeout(function () { el.style.opacity = "0"; }, 2600);
        setTimeout(function () {
            if (el.parentNode) { el.parentNode.removeChild(el); }
        }, 3050);
    }

    function apiMessage(res) {
        var data = res && res.data;
        return (data && (data.message || data.error)) || "Request failed";
    }

    /* "In Progress" -> "in-progress", matching the badge CSS classes. */
    function tone(value) {
        return String(value === null || value === undefined ? "" : value)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");
    }

    function badge(value) {
        var label = text(value);
        return '<span class="admin-badge ' + esc(tone(label)) + '">' +
            esc(label) + "</span>";
    }

    /* =========================================================
       STATE
       ========================================================= */

    var rows = [];
    var loaded = false;
    var editing = null;

    function filteredRows() {
        var search = $("complaintsSearch")
            ? $("complaintsSearch").value.trim().toLowerCase() : "";
        var category = $("complaintsCategory")
            ? $("complaintsCategory").value : "";
        var priority = $("complaintsPriority")
            ? $("complaintsPriority").value : "";
        var status = $("complaintsStatus")
            ? $("complaintsStatus").value : "";

        return rows.filter(function (row) {
            if (category && String(row.category || "") !== category) { return false; }
            if (priority && String(row.priority || "") !== priority) { return false; }
            if (status && String(row.status || "") !== status) { return false; }
            if (!search) { return true; }

            var haystack = [
                row.subject, row.description, row.category,
                row.location, row.priority, row.status,
                row.response, row.student_name
            ].map(function (value) {
                return String(value === null || value === undefined ? "" : value);
            }).join(" ").toLowerCase();

            return haystack.indexOf(search) !== -1;
        });
    }

    function render() {
        var body = $("complaintsBody");
        if (!body) { return; }

        var visible = filteredRows();
        var count = $("complaintsCount");

        if (count) {
            count.textContent = visible.length + " of " + rows.length +
                " complaints";
        }

        if (!visible.length) {
            body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
                (rows.length
                    ? "No complaints match your filters."
                    : "No complaints have been filed yet.") +
                "</td></tr>";
            return;
        }

        body.innerHTML = visible.map(function (row) {
            return "<tr>" +
                "<td><strong>" + esc(text(row.subject)) + "</strong></td>" +
                "<td>" + esc(text(row.category)) + "</td>" +
                "<td>" + badge(row.priority) + "</td>" +
                "<td>" + badge(row.status) + "</td>" +
                "<td>" + esc(text(row.student_name, "Unknown")) + "</td>" +
                "<td>" + esc(text(row.location)) + "</td>" +
                "<td>" + esc(prettyDate(row.created_at)) + "</td>" +
                '<td title="' + esc(text(row.response)) + '">' +
                    esc(truncate(row.response, 42)) + "</td>" +
                '<td class="admin-actions">' +
                    '<button class="admin-btn ghost sm" type="button" ' +
                        'data-cmp-edit="' + esc(row.id) + '">Edit</button> ' +
                    '<button class="admin-btn ghost sm danger" type="button" ' +
                        'data-cmp-delete="' + esc(row.id) + '">Delete</button>' +
                "</td>" +
            "</tr>";
        }).join("");
    }

    function load(force) {
        var body = $("complaintsBody");
        if (!body) { return Promise.resolve(); }

        if (loaded && !force) {
            render();
            return Promise.resolve();
        }

        body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
            "Loading complaints...</td></tr>";

        return CC.api("/api/complaints?all=1").then(function (res) {
            if (!res.ok || !res.data || res.data.success === false) {
                loaded = false;
                body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
                    "Could not load complaints: " + esc(apiMessage(res)) +
                    "</td></tr>";
                toast("Could not load complaints", "err");
                return;
            }

            rows = Array.isArray(res.data.data) ? res.data.data : [];
            loaded = true;
            render();
        }).catch(function () {
            loaded = false;
            body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
                "Cannot reach the CampusConnect backend.</td></tr>";
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       EDIT MODAL
       ========================================================= */

    function findRow(id) {
        var wanted = String(id);
        for (var i = 0; i < rows.length; i++) {
            if (String(rows[i].id) === wanted) { return rows[i]; }
        }
        return null;
    }

    function openForm(row) {
        editing = row || null;
        if (!editing) { return; }

        $("ceSubject").value = text(row.subject, "");
        $("ceDescription").value = text(row.description, "");
        $("ceCategory").value = CATEGORIES.indexOf(row.category) !== -1
            ? row.category : "Other";
        $("cePriority").value = PRIORITIES.indexOf(row.priority) !== -1
            ? row.priority : "Medium";
        $("ceStatus").value = STATUSES.indexOf(row.status) !== -1
            ? row.status : "Pending";
        $("ceLocation").value = text(row.location, "");
        $("ceResponse").value = text(row.response, "");

        $("complaintEditTitle").textContent = "Edit complaint";
        $("complaintEditSub").textContent = "Complaint #" + editing.id +
            (editing.student_name ? " · " + editing.student_name : "");
        $("complaintEditHint").textContent = "";

        $("complaintEditModal").hidden = false;
        $("ceSubject").focus();
    }

    function closeForm() {
        editing = null;
        $("complaintEditModal").hidden = true;
    }

    function saveForm() {
        if (!editing) { return; }

        var subject = $("ceSubject").value.trim();
        var description = $("ceDescription").value.trim();

        if (!subject) {
            toast("Subject cannot be empty", "err");
            $("ceSubject").focus();
            return;
        }

        if (!description) {
            toast("Description cannot be empty", "err");
            $("ceDescription").focus();
            return;
        }

        var payload = {
            subject: subject,
            description: description,
            category: $("ceCategory").value,
            priority: $("cePriority").value,
            status: $("ceStatus").value,
            location: $("ceLocation").value.trim(),
            response: $("ceResponse").value.trim()
        };

        var button = $("complaintEditSave");

        button.disabled = true;
        button.textContent = "Saving...";

        CC.api("/api/complaints/" + encodeURIComponent(editing.id), {
            method: "PUT",
            body: payload
        }).then(function (res) {
            button.disabled = false;
            button.textContent = "Save changes";

            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            closeForm();
            toast("Complaint updated", "ok");
            load(true);
        }).catch(function () {
            button.disabled = false;
            button.textContent = "Save changes";
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    function removeRow(row) {
        if (!window.confirm('Delete "' + text(row.subject, "this complaint") +
            '"?\nThis cannot be undone.')) {
            return;
        }

        CC.api("/api/complaints/" + encodeURIComponent(row.id), {
            method: "DELETE"
        }).then(function (res) {
            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            toast("Complaint deleted", "ok");
            load(true);
        }).catch(function () {
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       EVENTS
       ========================================================= */

    function init() {
        var body = $("complaintsBody");
        if (!body) { return; }

        var search = $("complaintsSearch");
        if (search) { search.addEventListener("input", render); }

        var category = $("complaintsCategory");
        if (category) { category.addEventListener("change", render); }

        var priority = $("complaintsPriority");
        if (priority) { priority.addEventListener("change", render); }

        var status = $("complaintsStatus");
        if (status) { status.addEventListener("change", render); }

        var refresh = $("complaintsRefresh");
        if (refresh) {
            refresh.addEventListener("click", function () { load(true); });
        }

        body.addEventListener("click", function (event) {
            var target = event.target;
            if (!target || !target.getAttribute) { return; }

            var editId = target.getAttribute("data-cmp-edit");
            if (editId) {
                var row = findRow(editId);
                if (row) { openForm(row); }
                return;
            }

            var deleteId = target.getAttribute("data-cmp-delete");
            if (deleteId) {
                var doomed = findRow(deleteId);
                if (doomed) { removeRow(doomed); }
            }
        });

        $("complaintEditClose").addEventListener("click", closeForm);
        $("complaintEditCancel").addEventListener("click", closeForm);
        $("complaintEditSave").addEventListener("click", saveForm);

        $("complaintEditModal").addEventListener("click", function (event) {
            if (event.target === $("complaintEditModal")) { closeForm(); }
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !$("complaintEditModal").hidden) {
                closeForm();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    window.CCAdminComplaints = {
        load: function () { return load(false); },
        reload: function () { return load(true); }
    };
})();
