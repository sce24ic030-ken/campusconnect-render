/* =========================================================
   admin-courses.js — Courses manager for the admin console.

   Load AFTER js/cc-session.js. The console's #courses view
   lists the whole catalogue (BCA, BBA and B.Com) and lets an
   administrator add, edit or delete a course.

   Reads and writes go through /api/courses. The GET returns a
   bare JSON array; POST/PUT/DELETE use the usual success
   envelope and are restricted to admins on the backend.
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    if (!CC) { return; }

    var PROGRAMS = ["BCA", "BBA", "BCOM"];

    var PROGRAM_LABELS = {
        BCA: "BCA",
        BBA: "BBA",
        BCOM: "B.Com"
    };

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

    function programKey(value) {
        var key = String(value === null || value === undefined ? "" : value)
            .toUpperCase()
            .replace(/[^A-Z]/g, "");
        return PROGRAMS.indexOf(key) !== -1 ? key : "BCA";
    }

    function programLabel(value) {
        var key = programKey(value);
        return PROGRAM_LABELS[key] || key;
    }

    function programBadge(value) {
        var key = programKey(value);
        return '<span class="admin-badge ' + key.toLowerCase() + '">' +
            esc(programLabel(key)) + "</span>";
    }

    /* =========================================================
       STATE
       ========================================================= */

    var rows = [];
    var loaded = false;
    var editing = null;
    var inFlight = null;

    function programOrder(value) {
        var key = programKey(value);
        if (key === "BCA") { return 1; }
        if (key === "BBA") { return 2; }
        return 3;
    }

    function sortRows() {
        rows.sort(function (a, b) {
            return (programOrder(a.program) - programOrder(b.program)) ||
                ((parseInt(a.semester, 10) || 0) - (parseInt(b.semester, 10) || 0)) ||
                String(a.course_code || "").localeCompare(String(b.course_code || ""));
        });
    }

    function filteredRows() {
        var search = $("coursesSearch")
            ? $("coursesSearch").value.trim().toLowerCase() : "";
        var program = $("coursesProgram") ? $("coursesProgram").value : "";
        var semester = $("coursesSemester") ? $("coursesSemester").value : "";

        return rows.filter(function (row) {
            if (program && programKey(row.program) !== program) { return false; }
            if (semester && String(row.semester) !== semester) { return false; }
            if (!search) { return true; }

            var haystack = [
                row.course_code, row.course_name, row.program,
                row.department, row.faculty_name, row.description,
                row.semester
            ].map(function (value) {
                return String(value === null || value === undefined ? "" : value);
            }).join(" ").toLowerCase();

            return haystack.indexOf(search) !== -1;
        });
    }

    function render() {
        var body = $("coursesBody");
        if (!body) { return; }

        var visible = filteredRows();
        var count = $("coursesCount");

        if (count) {
            count.textContent = visible.length + " of " + rows.length +
                " courses · BCA, BBA and B.Com catalogue";
        }

        if (!visible.length) {
            body.innerHTML = '<tr><td colspan="8" class="admin-empty">' +
                (rows.length
                    ? "No courses match your filters."
                    : "No courses have been added yet.") +
                "</td></tr>";
            return;
        }

        body.innerHTML = visible.map(function (row) {
            var code = text(row.course_code, "—");
            var name = text(row.course_name, "Untitled course");
            var description = text(row.description, "");

            return "<tr>" +
                "<td><strong>" + esc(code) + "</strong></td>" +
                '<td title="' + esc(description) + '">' + esc(name) + "</td>" +
                "<td>" + programBadge(row.program) + "</td>" +
                "<td>Sem " + esc(text(row.semester)) + "</td>" +
                "<td>" + esc(text(row.credits)) + "</td>" +
                "<td>" + esc(text(row.department)) + "</td>" +
                "<td>" + esc(text(row.faculty_name)) + "</td>" +
                '<td class="admin-actions">' +
                    '<button class="admin-btn ghost sm" type="button" ' +
                        'data-course-edit="' + esc(row.id) + '">Edit</button> ' +
                    '<button class="admin-btn ghost sm danger" type="button" ' +
                        'data-course-delete="' + esc(row.id) + '">Delete</button>' +
                "</td>" +
            "</tr>";
        }).join("");
    }

    function load(force) {
        var body = $("coursesBody");
        if (!body) { return Promise.resolve(); }

        if (loaded && !force) {
            render();
            return Promise.resolve();
        }

        if (inFlight) { return inFlight; }

        body.innerHTML = '<tr><td colspan="8" class="admin-empty">' +
            "Loading courses...</td></tr>";

        inFlight = CC.api("/api/courses").then(function (res) {
            var payload = res && res.data;
            var list = Array.isArray(payload)
                ? payload
                : (payload && Array.isArray(payload.data) ? payload.data : null);

            if (!res.ok || !list) {
                loaded = false;
                body.innerHTML = '<tr><td colspan="8" class="admin-empty">' +
                    "Could not load courses: " + esc(apiMessage(res)) +
                    "</td></tr>";
                toast("Could not load courses", "err");
                return;
            }

            rows = list;
            sortRows();
            loaded = true;
            render();
        }).catch(function () {
            loaded = false;
            body.innerHTML = '<tr><td colspan="8" class="admin-empty">' +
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

        var fallbackProgram = $("coursesProgram") && $("coursesProgram").value
            ? programKey($("coursesProgram").value)
            : "BCA";

        $("crCode").value = row ? text(row.course_code, "") : "";
        $("crName").value = row ? text(row.course_name, "") : "";
        $("crProgram").value = row ? programKey(row.program) : fallbackProgram;
        $("crSemester").value = row && row.semester
            ? String(Math.min(6, Math.max(1, parseInt(row.semester, 10) || 1)))
            : "1";
        $("crCredits").value = row && row.credits !== null &&
            row.credits !== undefined && row.credits !== ""
            ? row.credits : 3;
        $("crDepartment").value = row ? text(row.department, "") : "";
        $("crFaculty").value = row ? text(row.faculty_name, "") : "";
        $("crDescription").value = row ? text(row.description, "") : "";

        $("courseModalTitle").textContent = editing ? "Edit course" : "Add course";
        $("courseModalSub").textContent = editing
            ? "Course #" + editing.id + " · " + text(editing.course_code, "")
            : "Add a new subject to the CampusConnect catalogue";
        $("courseModalHint").textContent = "";

        $("courseModal").hidden = false;
        $("crCode").focus();
    }

    function closeForm() {
        editing = null;
        var modal = $("courseModal");
        if (modal) { modal.hidden = true; }
    }

    function saveForm() {
        var code = $("crCode").value.trim();
        var name = $("crName").value.trim();
        var program = programKey($("crProgram").value);
        var semester = parseInt($("crSemester").value, 10);
        var creditsText = String($("crCredits").value).trim();

        if (!code) {
            toast("Course code cannot be empty", "err");
            $("crCode").focus();
            return;
        }

        if (!name) {
            toast("Course name cannot be empty", "err");
            $("crName").focus();
            return;
        }

        if (isNaN(semester) || semester < 1) {
            toast("Pick a semester between 1 and 6", "err");
            $("crSemester").focus();
            return;
        }

        var credits = creditsText === "" ? 3 : Number(creditsText);
        if (isNaN(credits) || credits < 0 || Math.floor(credits) !== credits) {
            toast("Credits must be a whole number (0 or more)", "err");
            $("crCredits").focus();
            return;
        }

        var payload = {
            course_code: code,
            course_name: name,
            program: program,
            semester: semester,
            credits: credits,
            department: $("crDepartment").value.trim(),
            faculty_name: $("crFaculty").value.trim(),
            description: $("crDescription").value.trim()
        };

        var button = $("courseModalSave");
        var isEdit = !!editing;

        button.disabled = true;
        button.textContent = "Saving...";

        var request = isEdit
            ? CC.api("/api/courses/" + encodeURIComponent(editing.id), {
                method: "PUT",
                body: payload
            })
            : CC.api("/api/courses", {
                method: "POST",
                body: payload
            });

        request.then(function (res) {
            button.disabled = false;
            button.textContent = "Save course";

            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            closeForm();
            toast(isEdit ? "Course updated" : "Course added", "ok");
            load(true);
        }).catch(function () {
            button.disabled = false;
            button.textContent = "Save course";
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    function removeRow(row) {
        if (!window.confirm('Delete "' + text(row.course_code, "") + " - " +
            text(row.course_name, "this course") +
            '"?\nThis cannot be undone.')) {
            return;
        }

        CC.api("/api/courses/" + encodeURIComponent(row.id), {
            method: "DELETE"
        }).then(function (res) {
            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            toast("Course deleted", "ok");
            load(true);
        }).catch(function () {
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       EVENTS
       ========================================================= */

    function init() {
        var body = $("coursesBody");
        if (!body) { return; }

        var search = $("coursesSearch");
        if (search) { search.addEventListener("input", render); }

        var program = $("coursesProgram");
        if (program) { program.addEventListener("change", render); }

        var semester = $("coursesSemester");
        if (semester) { semester.addEventListener("change", render); }

        var refresh = $("coursesRefresh");
        if (refresh) {
            refresh.addEventListener("click", function () { load(true); });
        }

        var add = $("coursesAdd");
        if (add) {
            add.addEventListener("click", function () { openForm(null); });
        }

        body.addEventListener("click", function (event) {
            var target = event.target;
            if (!target || !target.getAttribute) { return; }

            var editId = target.getAttribute("data-course-edit");
            if (editId) {
                var row = findRow(editId);
                if (row) { openForm(row); }
                return;
            }

            var deleteId = target.getAttribute("data-course-delete");
            if (deleteId) {
                var doomed = findRow(deleteId);
                if (doomed) { removeRow(doomed); }
            }
        });

        $("courseModalClose").addEventListener("click", closeForm);
        $("courseModalCancel").addEventListener("click", closeForm);
        $("courseModalSave").addEventListener("click", saveForm);

        $("courseModal").addEventListener("click", function (event) {
            if (event.target === $("courseModal")) { closeForm(); }
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !$("courseModal").hidden) {
                closeForm();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    window.CCAdminCourses = {
        load: function () { return load(false); },
        reload: function () { return load(true); },
        closeForm: closeForm
    };
})();
