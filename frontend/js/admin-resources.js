/* =========================================================
   admin-resources.js — admin console views for the remaining
   campus resources: Exams, Placement, Results, Feedback,
   Campus Directory, Events and Notifications.

   Load AFTER js/cc-session.js and js/admin-crud.js. Each view
   is registered on window.CCAdminViews[view] so the console's
   showView() can call .load() the first time the tab opens.
   Every read/write goes through CC.api with the admin JWT.
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    var Crud = window.CCAdminCrud;
    if (!CC || !Crud) { return; }

    var H = Crud.helpers;
    var esc = H.esc;
    var text = H.text;

    function capitalize(value) {
        var s = String(value || "");
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    /* =========================================================
       SHARED OPTION LISTS & SOURCES
    ========================================================= */

    var EXAM_TYPES = ["Mid-Term", "Internal", "Practical", "End-Term", "Viva"];

    var RESULT_SEMESTERS = [
        { value: "1", label: "1st Semester" },
        { value: "2", label: "2nd Semester" },
        { value: "3", label: "3rd Semester" },
        { value: "4", label: "4th Semester" },
        { value: "5", label: "5th Semester" },
        { value: "6", label: "6th Semester" },
        { value: "7", label: "7th Semester" },
        { value: "8", label: "8th Semester" }
    ];

    var RESULT_GRADES = ["A+", "A", "B+", "B", "C", "D", "F"];

    var RESULT_STATUSES = ["Published", "Draft"];

    var CAMPUS_CATEGORIES = [
        "Academic", "Facility", "Food", "Hostel", "Lab", "Medical",
        "Placement", "Sports", "Administration", "Student Life", "Health",
        "Security", "Events", "Transport", "Other"
    ];

    var EVENT_CATEGORIES = [
        "Academic", "Technical", "Cultural", "Workshop", "Sports", "Career",
        "Seminar", "Social Service", "Placement", "Other"
    ];

    var NOTIFICATION_TYPES = [
        "General", "Academic", "Exam", "Event", "Placement", "Library",
        "Fee", "Campus", "announcement"
    ];

    var STUDENTS_SOURCE = {
        url: "/api/admin/users",
        filter: function (u) {
            return String(u.role || "").toLowerCase() === "student";
        },
        map: function (u) {
            var name = text(u.name, "Student #" + u.id);
            var extra = u.student_id || u.email || "";
            return {
                value: String(u.id),
                label: name + (extra ? " \u00b7 " + extra : "")
            };
        }
    };

    var COURSES_SOURCE = {
        url: "/api/courses",
        map: function (c) {
            return {
                value: String(c.id),
                label: (c.course_code ? c.course_code + " \u2014 " : "") +
                    text(c.course_name, "Course #" + c.id)
            };
        }
    };

    function semesterNumber(value) {
        var match = String(value === null || value === undefined ? "" : value)
            .match(/\d+/);
        return match ? String(Number(match[0])) : "";
    }

    function todayIso() {
        var now = new Date();
        var m = String(now.getMonth() + 1);
        var d = String(now.getDate());
        if (m.length < 2) { m = "0" + m; }
        if (d.length < 2) { d = "0" + d; }
        return now.getFullYear() + "-" + m + "-" + d;
    }

    /* =========================================================
       1. EXAMS
    ========================================================= */

    Crud.create({
        view: "exams",
        title: "Exams",
        noun: "exam",
        countUnit: "exams",
        addLabel: "+ Add Exam",
        addTitle: "Add Exam",
        editTitle: "Edit Exam",
        saveLabel: "Save exam",
        loadingText: "Loading exams...",
        searchPlaceholder: "Search exam, student, course, room...",
        api: "/api/exams",
        searchKeys: [
            "exam_name", "student_name", "course_name", "course_code",
            "room", "exam_type"
        ],
        sources: {
            students: STUDENTS_SOURCE,
            courses: COURSES_SOURCE
        },
        defaults: {
            exam_type: "Mid-Term"
        },
        fields: [
            { name: "user_id", label: "Student", type: "select", source: "students", required: true, allowEmpty: false },
            { name: "course_id", label: "Course", type: "select", source: "courses" },
            { name: "exam_name", label: "Exam name", type: "text", required: true, full: true, placeholder: "e.g. Mid-Semester Examination - DBMS" },
            { name: "exam_type", label: "Exam type", type: "select", options: EXAM_TYPES },
            { name: "exam_date", label: "Exam date", type: "date" },
            { name: "start_time", label: "Start time", type: "time" },
            { name: "end_time", label: "End time", type: "time" },
            { name: "room", label: "Room / venue", type: "text", placeholder: "e.g. Hall 1" }
        ],
        toForm: function (row) {
            return {
                user_id: row.user_id,
                course_id: row.course_id === null || row.course_id === undefined ? "" : row.course_id,
                exam_name: row.exam_name || "",
                exam_type: row.exam_type || "Mid-Term",
                exam_date: H.isoDate(row.exam_date),
                start_time: H.hm(row.start_time),
                end_time: H.hm(row.end_time),
                room: row.room || ""
            };
        },
        toPayload: function (v) {
            return {
                user_id: v.user_id,
                course_id: v.course_id === "" ? null : v.course_id,
                exam_name: v.exam_name,
                exam_type: v.exam_type,
                exam_date: v.exam_date,
                start_time: v.start_time,
                end_time: v.end_time,
                room: v.room
            };
        },
        titleOf: function (row) { return row.exam_name || "this exam"; },
        subtitleOf: function (row) {
            return "#" + row.id + " \u00b7 " + text(row.student_name, "Unassigned");
        },
        columns: [
            {
                label: "Exam",
                render: function (r, h) {
                    return "<strong>" + h.esc(text(r.exam_name)) + "</strong>" +
                        (r.course_name
                            ? '<div class="admin-muted" style="font-size:12px;margin-top:2px">' +
                              h.esc(r.course_name) + (r.course_code ? " (" + h.esc(r.course_code) + ")" : "") + "</div>"
                            : "");
                }
            },
            {
                label: "Student",
                render: function (r, h) { return h.esc(text(r.student_name)); }
            },
            {
                label: "Date",
                render: function (r, h) { return h.esc(h.prettyDate(r.exam_date)); }
            },
            {
                label: "Time",
                render: function (r, h) { return h.esc(h.clockRange(r.start_time, r.end_time)); }
            },
            { label: "Room", render: function (r, h) { return h.esc(text(r.room)); } },
            {
                label: "Type",
                render: function (r, h) {
                    return r.exam_type ? h.badge(r.exam_type, "open") : "\u2014";
                }
            }
        ],
        filters: [
            { label: "All exam types", field: "exam_type" }
        ],
        emptyText: "No exams scheduled yet."
    });

    /* =========================================================
       2. PLACEMENT
    ========================================================= */

    function placementStatus(row) {
        var iso = H.isoDate(row.application_deadline);
        if (!iso) { return "Open"; }
        return iso < todayIso() ? "Closed" : "Open";
    }

    Crud.create({
        view: "placement",
        title: "Placement Opportunities",
        noun: "placement",
        countUnit: "placements",
        addLabel: "+ Add Placement",
        addTitle: "Add Placement",
        editTitle: "Edit Placement",
        saveLabel: "Save placement",
        loadingText: "Loading placements...",
        searchPlaceholder: "Search company, role, location...",
        searchKeys: ["company_name", "job_role", "package", "location", "eligibility", "description"],
        api: "/api/placements",
        fields: [
            { name: "company_name", label: "Company", type: "text", required: true },
            { name: "job_role", label: "Job role", type: "text", placeholder: "e.g. Software Engineer" },
            { name: "package", label: "Package", type: "text", placeholder: "e.g. Rs. 6.0 LPA" },
            { name: "location", label: "Location", type: "text", placeholder: "e.g. Bengaluru" },
            { name: "application_deadline", label: "Application deadline", type: "date" },
            { name: "application_link", label: "Application link", type: "url", placeholder: "https://..." },
            { name: "eligibility", label: "Eligibility", type: "text", full: true, placeholder: "e.g. BCA / BBA final year, 60%+" },
            { name: "description", label: "Description", type: "textarea", full: true }
        ],
        toForm: function (row) {
            return {
                company_name: row.company_name || "",
                job_role: row.job_role || "",
                package: row.package || "",
                location: row.location || "",
                application_deadline: H.isoDate(row.application_deadline),
                application_link: row.application_link || "",
                eligibility: row.eligibility || "",
                description: row.description || ""
            };
        },
        titleOf: function (row) { return row.company_name || "this placement"; },
        subtitleOf: function (row) {
            return "#" + row.id + (row.job_role ? " \u00b7 " + row.job_role : "");
        },
        columns: [
            { label: "Company", render: function (r, h) { return "<strong>" + h.esc(text(r.company_name)) + "</strong>"; } },
            { label: "Role", render: function (r, h) { return h.esc(text(r.job_role)); } },
            { label: "Package", render: function (r, h) { return h.esc(text(r.package)); } },
            { label: "Location", render: function (r, h) { return h.esc(text(r.location)); } },
            { label: "Deadline", render: function (r, h) { return h.esc(h.prettyDate(r.application_deadline)); } },
            {
                label: "Status",
                render: function (r, h) {
                    var status = placementStatus(r);
                    return h.badge(status, status === "Open" ? "resolved" : "closed");
                }
            }
        ],
        filters: [
            {
                label: "All statuses",
                options: [
                    { value: "open", label: "Open" },
                    { value: "closed", label: "Closed" }
                ],
                match: function (row, value) {
                    return placementStatus(row).toLowerCase() === value;
                }
            }
        ],
        emptyText: "No placement opportunities yet."
    });

    /* =========================================================
       3. RESULTS
    ========================================================= */

    function computeGrade(marks, maxMarks) {
        var m = Number(marks);
        var max = Number(maxMarks) || 100;
        if (!isFinite(m) || max <= 0) { return ""; }
        var pct = (m / max) * 100;
        if (pct >= 90) { return "A+"; }
        if (pct >= 80) { return "A"; }
        if (pct >= 70) { return "B+"; }
        if (pct >= 60) { return "B"; }
        if (pct >= 50) { return "C"; }
        if (pct >= 40) { return "D"; }
        return "F";
    }

    Crud.create({
        view: "results",
        title: "Results",
        noun: "result",
        countUnit: "results",
        addLabel: "+ Add Result",
        addTitle: "Add Result",
        editTitle: "Edit Result",
        saveLabel: "Save result",
        loadingText: "Loading results...",
        searchPlaceholder: "Search student, subject, grade...",
        searchKeys: ["student_name", "subject", "course_code", "semester", "grade", "result_status"],
        api: "/api/results",
        sources: { students: STUDENTS_SOURCE },
        defaults: {
            semester: "1",
            max_marks: "100",
            result_status: "Published"
        },
        fields: [
            { name: "user_id", label: "Student", type: "select", source: "students", required: true, allowEmpty: false },
            { name: "subject", label: "Subject", type: "text", required: true, placeholder: "e.g. Database Management System" },
            { name: "course_code", label: "Course code", type: "text", placeholder: "e.g. BCA301" },
            { name: "semester", label: "Semester", type: "select", options: RESULT_SEMESTERS, required: true, allowEmpty: false },
            { name: "marks", label: "Marks obtained", type: "number", min: 0, step: 1, placeholder: "e.g. 78" },
            { name: "max_marks", label: "Maximum marks", type: "number", min: 0, step: 1 },
            { name: "grade", label: "Grade", type: "select", options: RESULT_GRADES, placeholder: "Auto from marks" },
            { name: "result_status", label: "Status", type: "select", options: RESULT_STATUSES }
        ],
        toForm: function (row) {
            var sem = semesterNumber(row.semester);
            return {
                user_id: row.user_id,
                subject: row.subject || "",
                course_code: row.course_code || "",
                semester: sem || "1",
                marks: row.marks === null || row.marks === undefined ? "" : row.marks,
                max_marks: row.max_marks === null || row.max_marks === undefined ? "100" : row.max_marks,
                grade: row.grade || "",
                result_status: row.result_status || "Published"
            };
        },
        validate: function (v) {
            if (v.marks !== "" && Number(v.marks) < 0) { return "Marks cannot be negative"; }
            if (v.max_marks !== "" && Number(v.max_marks) <= 0) { return "Maximum marks must be greater than zero"; }
            if (v.marks !== "" && v.max_marks !== "" && Number(v.marks) > Number(v.max_marks)) {
                return "Marks cannot exceed maximum marks";
            }
            return "";
        },
        toPayload: function (v) {
            var maxMarks = v.max_marks === "" ? 100 : Number(v.max_marks);
            var grade = v.grade;
            if (!grade && v.marks !== "") { grade = computeGrade(v.marks, maxMarks); }
            return {
                user_id: v.user_id,
                subject: v.subject,
                course_code: v.course_code,
                semester: v.semester === "" ? null : v.semester,
                marks: v.marks === "" ? null : v.marks,
                max_marks: maxMarks,
                grade: grade,
                result_status: v.result_status || "Published"
            };
        },
        titleOf: function (row) {
            return (row.student_name || "student") + " \u2013 " + (row.subject || "result");
        },
        subtitleOf: function (row) {
            return "#" + row.id + (row.course_code ? " \u00b7 " + row.course_code : "");
        },
        columns: [
            { label: "Student", render: function (r, h) { return h.esc(text(r.student_name)); } },
            {
                label: "Subject",
                render: function (r, h) {
                    return "<strong>" + h.esc(text(r.subject)) + "</strong>" +
                        (r.course_code
                            ? '<div class="admin-muted" style="font-size:12px;margin-top:2px">' + h.esc(r.course_code) + "</div>"
                            : "");
                }
            },
            {
                label: "Semester",
                render: function (r, h) {
                    var n = semesterNumber(r.semester);
                    return h.esc(n ? "Sem " + n : text(r.semester));
                }
            },
            {
                label: "Marks",
                render: function (r, h) {
                    if (r.marks === null || r.marks === undefined) { return "\u2014"; }
                    return h.esc(String(r.marks) + " / " + String(r.max_marks === null || r.max_marks === undefined ? 100 : r.max_marks));
                }
            },
            {
                label: "Grade",
                render: function (r, h) {
                    var grade = r.grade || computeGrade(r.marks, r.max_marks);
                    if (!grade) { return "\u2014"; }
                    var passing = grade !== "F" && grade !== "E";
                    return h.badge(grade, passing ? "resolved" : "rejected");
                }
            },
            {
                label: "Status",
                render: function (r, h) {
                    var status = text(r.result_status, "Published");
                    return h.badge(status, status === "Published" ? "resolved" : "pending");
                }
            }
        ],
        filters: [
            {
                label: "All semesters",
                options: RESULT_SEMESTERS,
                match: function (row, value) {
                    return semesterNumber(row.semester) === value;
                }
            },
            { label: "All statuses", field: "result_status" }
        ],
        emptyText: "No results recorded yet."
    });

    /* =========================================================
       4. FEEDBACK
    ========================================================= */

    var RATING_OPTIONS = [
        { value: "5", label: "5 \u2014 Excellent" },
        { value: "4", label: "4 \u2014 Good" },
        { value: "3", label: "3 \u2014 Average" },
        { value: "2", label: "2 \u2014 Poor" },
        { value: "1", label: "1 \u2014 Very poor" }
    ];

    Crud.create({
        view: "feedback",
        title: "Student Feedback",
        noun: "feedback entry",
        countUnit: "feedback entries",
        addLabel: "+ Add Feedback",
        addTitle: "Add Feedback",
        editTitle: "Edit Feedback",
        saveLabel: "Save feedback",
        loadingText: "Loading feedback...",
        searchPlaceholder: "Search student or message...",
        searchKeys: ["student_name", "message", "rating"],
        listUrl: "/api/feedback/all",
        api: "/api/feedback",
        sources: { students: STUDENTS_SOURCE },
        defaults: { rating: "5" },
        fields: [
            { name: "user_id", label: "Student", type: "select", source: "students", placeholder: "Current admin (default)" },
            { name: "rating", label: "Rating", type: "select", options: RATING_OPTIONS, required: true, allowEmpty: false },
            { name: "message", label: "Message", type: "textarea", full: true }
        ],
        toForm: function (row) {
            return {
                user_id: row.user_id,
                rating: String(row.rating || "5"),
                message: row.message || ""
            };
        },
        toPayload: function (v) {
            return {
                user_id: v.user_id === "" ? null : v.user_id,
                rating: v.rating,
                message: v.message
            };
        },
        titleOf: function (row) {
            return "feedback from " + text(row.student_name, "student");
        },
        subtitleOf: function (row) { return "#" + row.id; },
        columns: [
            { label: "Student", render: function (r, h) { return h.esc(text(r.student_name)); } },
            {
                label: "Rating",
                render: function (r, h) {
                    var n = Math.max(0, Math.min(5, Number(r.rating) || 0));
                    var stars = "";
                    for (var i = 0; i < 5; i++) { stars += i < n ? "\u2605" : "\u2606"; }
                    return '<span style="color:#f0a020;letter-spacing:1px">' + stars + "</span>" +
                        ' <span class="admin-muted">' + n + "/5</span>";
                }
            },
            {
                label: "Message",
                render: function (r, h) { return h.esc(h.truncate(r.message, 90)); }
            },
            {
                label: "Date",
                render: function (r, h) { return h.esc(h.prettyDate(r.created_at)); }
            }
        ],
        filters: [
            {
                label: "All ratings",
                options: RATING_OPTIONS,
                match: function (row, value) { return String(row.rating) === value; }
            }
        ],
        emptyText: "No feedback submitted yet."
    });

    /* =========================================================
       5. CAMPUS DIRECTORY
    ========================================================= */

    Crud.create({
        view: "campus",
        title: "Campus Directory",
        noun: "facility",
        countUnit: "campus facilities",
        addLabel: "+ Add Facility",
        addTitle: "Add Campus Facility",
        editTitle: "Edit Campus Facility",
        saveLabel: "Save facility",
        loadingText: "Loading campus facilities...",
        searchPlaceholder: "Search name, location, description...",
        searchKeys: ["name", "category", "location", "contact", "description"],
        api: "/api/campus",
        fields: [
            { name: "name", label: "Name", type: "text", required: true },
            { name: "category", label: "Category", type: "select", options: CAMPUS_CATEGORIES },
            { name: "location", label: "Location", type: "text", placeholder: "e.g. Block A, Ground Floor" },
            { name: "contact", label: "Contact", type: "text", placeholder: "Phone or email" },
            { name: "description", label: "Description", type: "textarea", full: true }
        ],
        toForm: function (row) {
            return {
                name: row.name || "",
                category: row.category || "",
                location: row.location || "",
                contact: row.contact || "",
                description: row.description || ""
            };
        },
        titleOf: function (row) { return row.name || "this facility"; },
        columns: [
            { label: "Facility", render: function (r, h) { return "<strong>" + h.esc(text(r.name)) + "</strong>"; } },
            { label: "Category", render: function (r, h) { return r.category ? h.badge(r.category, "open") : "\u2014"; } },
            { label: "Location", render: function (r, h) { return h.esc(text(r.location)); } },
            { label: "Contact", render: function (r, h) { return h.esc(text(r.contact)); } },
            { label: "Description", render: function (r, h) { return h.esc(h.truncate(r.description, 70)); } }
        ],
        filters: [
            { label: "All categories", field: "category" }
        ],
        emptyText: "No campus facilities listed yet."
    });

    /* =========================================================
       6. EVENTS
    ========================================================= */

    Crud.create({
        view: "events",
        title: "Campus Events",
        noun: "event",
        countUnit: "events",
        addLabel: "+ Add Event",
        addTitle: "Add Event",
        editTitle: "Edit Event",
        saveLabel: "Save event",
        loadingText: "Loading events...",
        searchPlaceholder: "Search title, category, venue...",
        searchKeys: ["title", "description", "location", "category"],
        api: "/api/events",
        fields: [
            { name: "title", label: "Event title", type: "text", required: true, full: true },
            { name: "category", label: "Category", type: "select", options: EVENT_CATEGORIES },
            { name: "event_date", label: "Event date", type: "date" },
            { name: "start_time", label: "Start time", type: "time" },
            { name: "end_time", label: "End time", type: "time" },
            { name: "location", label: "Venue", type: "text", placeholder: "e.g. Main Auditorium" },
            { name: "image", label: "Image URL", type: "url", placeholder: "https://..." },
            { name: "description", label: "Description", type: "textarea", full: true }
        ],
        toForm: function (row) {
            return {
                title: row.title || "",
                category: row.category || "",
                event_date: H.isoDate(row.event_date),
                start_time: H.hm(row.start_time),
                end_time: H.hm(row.end_time),
                location: row.location || "",
                image: row.image || "",
                description: row.description || ""
            };
        },
        titleOf: function (row) { return row.title || "this event"; },
        subtitleOf: function (row) {
            return "#" + row.id + (row.event_date ? " \u00b7 " + H.prettyDate(row.event_date) : "");
        },
        columns: [
            {
                label: "Event",
                render: function (r, h) {
                    return "<strong>" + h.esc(text(r.title)) + "</strong>" +
                        (r.description
                            ? '<div class="admin-muted" style="font-size:12px;margin-top:2px">' + h.esc(h.truncate(r.description, 64)) + "</div>"
                            : "");
                }
            },
            { label: "Category", render: function (r, h) { return r.category ? h.badge(r.category, "open") : "\u2014"; } },
            { label: "Date", render: function (r, h) { return h.esc(h.prettyDate(r.event_date)); } },
            { label: "Time", render: function (r, h) { return h.esc(h.clockRange(r.start_time, r.end_time)); } },
            { label: "Venue", render: function (r, h) { return h.esc(text(r.location)); } }
        ],
        filters: [
            { label: "All categories", field: "category" }
        ],
        emptyText: "No events scheduled yet."
    });

    /* =========================================================
       7. NOTIFICATIONS (plus a broadcast dialog)
    ========================================================= */

    var notifications = Crud.create({
        view: "notifications",
        title: "Notifications",
        noun: "notification",
        countUnit: "notifications",
        addLabel: "+ Add Notification",
        addTitle: "Send Notification",
        editTitle: "Edit Notification",
        saveLabel: "Save notification",
        loadingText: "Loading notifications...",
        searchPlaceholder: "Search title, message, student...",
        searchKeys: ["title", "message", "student_name", "type"],
        api: "/api/notifications",
        sources: { students: STUDENTS_SOURCE },
        defaults: { type: "General" },
        fields: [
            { name: "user_id", label: "Recipient student", type: "select", source: "students", required: true },
            { name: "type", label: "Type", type: "select", options: NOTIFICATION_TYPES },
            { name: "title", label: "Title", type: "text", required: true, full: true },
            { name: "message", label: "Message", type: "textarea", required: true, full: true }
        ],
        toForm: function (row) {
            return {
                user_id: row.user_id,
                type: row.type || "General",
                title: row.title || "",
                message: row.message || ""
            };
        },
        toPayload: function (v) {
            return {
                user_id: v.user_id,
                type: v.type || "General",
                title: v.title,
                message: v.message
            };
        },
        titleOf: function (row) { return row.title || "this notification"; },
        subtitleOf: function (row) {
            return "#" + row.id + " \u00b7 " + text(row.student_name, "Unknown recipient");
        },
        columns: [
            {
                label: "Recipient",
                render: function (r, h) { return h.esc(text(r.student_name, "All / unknown")); }
            },
            {
                label: "Notification",
                render: function (r, h) {
                    return "<strong>" + h.esc(text(r.title)) + "</strong>" +
                        '<div class="admin-muted" style="font-size:12px;margin-top:2px">' +
                        h.esc(h.truncate(r.message, 80)) + "</div>";
                }
            },
            {
                label: "Type",
                render: function (r, h) {
                    return r.type ? h.badge(r.type, "open") : "\u2014";
                }
            },
            {
                label: "Status",
                render: function (r, h) {
                    var read = Number(r.is_read) === 1;
                    return h.badge(read ? "Read" : "Unread", read ? "closed" : "pending");
                }
            },
            {
                label: "Sent",
                render: function (r, h) { return h.esc(h.prettyDate(r.created_at)); }
            }
        ],
        filters: [
            { label: "All types", field: "type" },
            {
                label: "All statuses",
                options: [
                    { value: "unread", label: "Unread" },
                    { value: "read", label: "Read" }
                ],
                match: function (row, value) {
                    var read = Number(row.is_read) === 1;
                    return value === "read" ? read : !read;
                }
            }
        ],
        emptyText: "No notifications yet."
    });

    /* Broadcast dialog: lets an admin send one announcement to every
       student through POST /api/notifications/broadcast. */
    function setupBroadcast() {
        var addBtn = document.getElementById("notificationsAdd");
        var section = document.getElementById("view-notifications");
        if (!addBtn || !section || document.getElementById("notificationsBroadcast")) { return; }

        var btn = document.createElement("button");
        btn.type = "button";
        btn.id = "notificationsBroadcast";
        btn.className = "admin-btn ghost";
        btn.textContent = "\uD83D\uDCE2 Broadcast to all";
        addBtn.parentNode.insertBefore(btn, addBtn);

        var modal = document.createElement("div");
        modal.className = "admin-modal";
        modal.id = "broadcastModal";
        modal.hidden = true;
        modal.innerHTML =
            '<div class="admin-modal-box" role="dialog" aria-modal="true" aria-labelledby="broadcastTitleHeading">' +
                '<div class="admin-modal-top">' +
                    '<div>' +
                        '<h3 id="broadcastTitleHeading">Broadcast Notification</h3>' +
                        '<small>Send one announcement to every student account</small>' +
                    '</div>' +
                    '<button class="admin-modal-close" type="button" id="broadcastClose" aria-label="Close">&#10005;</button>' +
                '</div>' +
                '<div class="admin-form">' +
                    '<div class="admin-field full">' +
                        '<label for="broadcastTitle">Title *</label>' +
                        '<input id="broadcastTitle" type="text" autocomplete="off" placeholder="e.g. Campus closed tomorrow">' +
                    '</div>' +
                    '<div class="admin-field full">' +
                        '<label for="broadcastType">Type</label>' +
                        '<select id="broadcastType">' +
                            NOTIFICATION_TYPES.map(function (t) {
                                return '<option value="' + esc(t) + '">' + esc(t) + '</option>';
                            }).join("") +
                        '</select>' +
                    '</div>' +
                    '<div class="admin-field full">' +
                        '<label for="broadcastMessage">Message *</label>' +
                        '<textarea id="broadcastMessage" rows="4"></textarea>' +
                    '</div>' +
                    '<div class="admin-form-foot">' +
                        '<span class="admin-hint" id="broadcastHint"></span>' +
                        '<div class="admin-actions">' +
                            '<button class="admin-btn ghost" type="button" id="broadcastCancel">Cancel</button> ' +
                            '<button class="admin-btn" type="button" id="broadcastSend">Send broadcast</button>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>';
        document.body.appendChild(modal);

        function closeModal() {
            modal.hidden = true;
        }

        function openModal() {
            document.getElementById("broadcastTitle").value = "";
            document.getElementById("broadcastMessage").value = "";
            document.getElementById("broadcastType").value = "announcement";
            document.getElementById("broadcastHint").textContent = "";
            modal.hidden = false;
            document.getElementById("broadcastTitle").focus();
        }

        function sendBroadcast() {
            var title = document.getElementById("broadcastTitle").value.trim();
            var message = document.getElementById("broadcastMessage").value.trim();
            var type = document.getElementById("broadcastType").value || "announcement";
            var hint = document.getElementById("broadcastHint");

            if (!title || !message) {
                hint.textContent = "Title and message are required.";
                return;
            }

            var sendBtn = document.getElementById("broadcastSend");
            sendBtn.disabled = true;
            sendBtn.textContent = "Sending...";
            hint.textContent = "";

            CC.api("/api/notifications/broadcast", {
                method: "POST",
                body: { title: title, message: message, type: type }
            }).then(function (res) {
                sendBtn.disabled = false;
                sendBtn.textContent = "Send broadcast";

                if (!res.ok || !res.data || res.data.success === false) {
                    var body = res && res.data;
                    hint.textContent = (body && (body.message || body.error)) || "Could not send broadcast.";
                    return;
                }

                var sent = res.data.data && res.data.data.sent;
                H.toast(typeof sent === "number"
                    ? "Broadcast sent to " + sent + " student(s)"
                    : "Broadcast sent", "ok");
                closeModal();
                if (notifications) { notifications.reload(); }
            }).catch(function () {
                sendBtn.disabled = false;
                sendBtn.textContent = "Send broadcast";
                hint.textContent = "Cannot reach the CampusConnect backend.";
            });
        }

        btn.addEventListener("click", openModal);
        document.getElementById("broadcastClose").addEventListener("click", closeModal);
        document.getElementById("broadcastCancel").addEventListener("click", closeModal);
        document.getElementById("broadcastSend").addEventListener("click", sendBroadcast);
        modal.addEventListener("click", function (event) {
            if (event.target === modal) { closeModal(); }
        });
        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !modal.hidden) { closeModal(); }
        });
    }

    setupBroadcast();
})();
