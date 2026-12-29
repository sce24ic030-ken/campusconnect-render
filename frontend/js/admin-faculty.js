/* =========================================================
   admin-faculty.js — Faculty manager for the admin console.

   Load AFTER js/cc-session.js. The console's #faculty view
   lists the whole department directory and lets an
   administrator add, edit or delete a faculty member.

   Reads and writes go through /api/faculty. The GET returns
   { success: true, data: [...] }; POST/PUT/DELETE use the same
   envelope and are restricted to admins on the backend.
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    if (!CC) { return; }

    function $(id) { return document.getElementById(id); }

    function esc(value) { return CC.escapeHtml(value); }

    function text(value, fallback) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        return v || (fallback || "—");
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

    /* =========================================================
       STATE
       ========================================================= */

    var rows = [];
    var loaded = false;
    var editing = null;
    var inFlight = null;

    function rebuildDepartments() {
        var select = $("facultyDepartment");
        if (!select) { return; }

        var current = select.value;
        var seen = {};
        var departments = [];

        rows.forEach(function (row) {
            var dept = String(row.department === null || row.department === undefined
                ? "" : row.department).trim();
            if (!dept) { return; }
            var key = dept.toLowerCase();
            if (seen[key]) { return; }
            seen[key] = true;
            departments.push(dept);
        });

        departments.sort(function (a, b) {
            return a.localeCompare(b);
        });

        select.innerHTML = '<option value="">All departments</option>';
        departments.forEach(function (dept) {
            var option = document.createElement("option");
            option.value = dept;
            option.textContent = dept;
            select.appendChild(option);
        });

        select.value = departments.indexOf(current) !== -1 ? current : "";
    }

    function filteredRows() {
        var search = $("facultySearch")
            ? $("facultySearch").value.trim().toLowerCase() : "";
        var department = $("facultyDepartment") ? $("facultyDepartment").value : "";

        return rows.filter(function (row) {
            if (department && String(row.department || "").trim() !== department) {
                return false;
            }
            if (!search) { return true; }

            var haystack = [
                row.name, row.department, row.designation,
                row.subject, row.email, row.phone
            ].map(function (value) {
                return String(value === null || value === undefined ? "" : value);
            }).join(" ").toLowerCase();

            return haystack.indexOf(search) !== -1;
        });
    }

    function render() {
        var body = $("facultyBody");
        if (!body) { return; }

        var visible = filteredRows();
        var count = $("facultyCount");

        if (count) {
            count.textContent = visible.length + " of " + rows.length +
                " faculty members";
        }

        if (!visible.length) {
            body.innerHTML = '<tr><td colspan="7" class="admin-empty">' +
                (rows.length
                    ? "No faculty members match your filters."
                    : "No faculty members have been added yet.") +
                "</td></tr>";
            return;
        }

        body.innerHTML = visible.map(function (row) {
            return "<tr>" +
                "<td><strong>" + esc(text(row.name, "Unnamed")) + "</strong></td>" +
                "<td>" + esc(text(row.department)) + "</td>" +
                "<td>" + esc(text(row.designation)) + "</td>" +
                "<td>" + esc(text(row.subject)) + "</td>" +
                "<td>" + esc(text(row.email)) + "</td>" +
                "<td>" + esc(text(row.phone)) + "</td>" +
                '<td class="admin-actions">' +
                    '<button class="admin-btn ghost sm" type="button" ' +
                        'data-fac-edit="' + esc(row.id) + '">Edit</button> ' +
                    '<button class="admin-btn ghost sm danger" type="button" ' +
                        'data-fac-delete="' + esc(row.id) + '">Delete</button>' +
                "</td>" +
            "</tr>";
        }).join("");
    }

    function load(force) {
        var body = $("facultyBody");
        if (!body) { return Promise.resolve(); }

        if (loaded && !force) {
            render();
            return Promise.resolve();
        }

        if (inFlight) { return inFlight; }

        body.innerHTML = '<tr><td colspan="7" class="admin-empty">' +
            "Loading faculty...</td></tr>";

        inFlight = CC.api("/api/faculty").then(function (res) {
            var payload = res && res.data;
            var list = Array.isArray(payload)
                ? payload
                : (payload && Array.isArray(payload.data) ? payload.data : null);

            if (!res.ok || !list) {
                loaded = false;
                body.innerHTML = '<tr><td colspan="7" class="admin-empty">' +
                    "Could not load faculty: " + esc(apiMessage(res)) +
                    "</td></tr>";
                toast("Could not load faculty", "err");
                return;
            }

            rows = list;
            loaded = true;
            rebuildDepartments();
            render();
        }).catch(function () {
            loaded = false;
            body.innerHTML = '<tr><td colspan="7" class="admin-empty">' +
                "Cannot reach the CampusConnect backend.</td></tr>";
            toast("Cannot reach the CampusConnect backend", "err");
        }).then(function (value) {
            inFlight = null;
            return value;
        });

        return inFlight;
    }

    /* =========================================================
       ADD / EDIT MODAL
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

        $("facName").value = row ? text(row.name, "") : "";
        $("facDepartment").value = row ? text(row.department, "") : "";
        $("facDesignation").value = row ? text(row.designation, "") : "";
        $("facEmail").value = row ? text(row.email, "") : "";
        $("facPhone").value = row ? text(row.phone, "") : "";
        $("facSubject").value = row ? text(row.subject, "") : "";

        $("facultyEditTitle").textContent =
            editing ? "Edit faculty member" : "Add faculty member";
        $("facultyEditSub").textContent = editing
            ? "Faculty #" + editing.id + " · " + text(editing.name, "")
            : "Appears on the Faculty page straight away";
        $("facultyEditHint").textContent = "";

        $("facultyEditModal").hidden = false;
        $("facName").focus();
    }

    function closeForm() {
        editing = null;
        var modal = $("facultyEditModal");
        if (modal) { modal.hidden = true; }
    }

    function saveForm() {
        var name = $("facName").value.trim();

        if (!name) {
            toast("Name cannot be empty", "err");
            $("facName").focus();
            return;
        }

        var payload = {
            name: name,
            department: $("facDepartment").value.trim(),
            designation: $("facDesignation").value.trim(),
            subject: $("facSubject").value.trim(),
            email: $("facEmail").value.trim(),
            phone: $("facPhone").value.trim()
        };

        var button = $("facultyEditSave");
        var isEdit = !!editing;

        button.disabled = true;
        button.textContent = "Saving...";

        var request = isEdit
            ? CC.api("/api/faculty/" + encodeURIComponent(editing.id), {
                method: "PUT",
                body: payload
            })
            : CC.api("/api/faculty", {
                method: "POST",
                body: payload
            });

        request.then(function (res) {
            button.disabled = false;
            button.textContent = "Save faculty";

            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            closeForm();
            toast(isEdit ? "Faculty member updated" : "Faculty member added", "ok");
            load(true);
        }).catch(function () {
            button.disabled = false;
            button.textContent = "Save faculty";
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    function removeRow(row) {
        if (!window.confirm('Delete "' + text(row.name, "this faculty member") +
            '"?\nThis cannot be undone.')) {
            return;
        }

        CC.api("/api/faculty/" + encodeURIComponent(row.id), {
            method: "DELETE"
        }).then(function (res) {
            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            toast("Faculty member deleted", "ok");
            load(true);
        }).catch(function () {
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       EVENTS
       ========================================================= */

    function init() {
        var body = $("facultyBody");
        if (!body) { return; }

        var search = $("facultySearch");
        if (search) { search.addEventListener("input", render); }

        var department = $("facultyDepartment");
        if (department) { department.addEventListener("change", render); }

        var refresh = $("facultyRefresh");
        if (refresh) {
            refresh.addEventListener("click", function () { load(true); });
        }

        var add = $("facultyAdd");
        if (add) {
            add.addEventListener("click", function () { openForm(null); });
        }

        body.addEventListener("click", function (event) {
            var target = event.target;
            if (!target || !target.getAttribute) { return; }

            var editId = target.getAttribute("data-fac-edit");
            if (editId) {
                var row = findRow(editId);
                if (row) { openForm(row); }
                return;
            }

            var deleteId = target.getAttribute("data-fac-delete");
            if (deleteId) {
                var doomed = findRow(deleteId);
                if (doomed) { removeRow(doomed); }
            }
        });

        $("facultyEditClose").addEventListener("click", closeForm);
        $("facultyEditCancel").addEventListener("click", closeForm);
        $("facultyEditSave").addEventListener("click", saveForm);

        $("facultyEditModal").addEventListener("click", function (event) {
            if (event.target === $("facultyEditModal")) { closeForm(); }
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !$("facultyEditModal").hidden) {
                closeForm();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    window.CCAdminFaculty = {
        load: function () { return load(false); },
        reload: function () { return load(true); },
        openCreate: function () { openForm(null); },
        closeForm: closeForm
    };
})();
