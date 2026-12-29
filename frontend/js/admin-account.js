/* =========================================================
   admin-account.js — Profile and Settings views for the
   CampusConnect admin console.

   Load AFTER js/cc-session.js. Registers CCAdminViews.profile
   and CCAdminViews.settings so showView() can load them.
   Profile reads/writes /api/students/me; settings reads and
   writes /api/settings. Both act on the signed-in admin.
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    if (!CC) { return; }

    var VIEWS = window.CCAdminViews = window.CCAdminViews || {};

    function $(id) { return document.getElementById(id); }

    function esc(value) { return CC.escapeHtml(value); }

    function toast(message, kind) {
        if (window.CCAdminCrud && window.CCAdminCrud.helpers) {
            window.CCAdminCrud.helpers.toast(message, kind);
            return;
        }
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
        var body = res && res.data;
        if (body && body.data && typeof body.data === "object" && body.data.message) {
            return body.data.message;
        }
        return (body && (body.message || body.error)) || "Request failed";
    }

    function payloadOf(res) {
        var body = res && res.data;
        if (!body) { return null; }
        if (body.data && !Array.isArray(body.data)) { return body.data; }
        return body;
    }

    function initials(name) {
        var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
        if (!parts.length) { return "AD"; }
        var out = parts[0].charAt(0);
        if (parts.length > 1) { out += parts[parts.length - 1].charAt(0); }
        return out.toUpperCase();
    }

    function mountPoint() {
        var anchor = $("view-overview") || $("view-users");
        return anchor ? anchor.parentNode : null;
    }

    /* =========================================================
       PROFILE
    ========================================================= */

    var profileState = {
        row: null,
        loaded: false,
        inFlight: null,
        saving: false
    };

    function buildProfile() {
        if ($("view-profile")) { return; }
        var parent = mountPoint();
        if (!parent) { return; }

        var section = document.createElement("section");
        section.id = "view-profile";
        section.hidden = true;
        section.innerHTML =
            '<div class="admin-section-head">' +
                '<div>' +
                    '<h2>My Profile</h2>' +
                    '<p>Your CampusConnect administrator account</p>' +
                '</div>' +
            '</div>' +
            '<div class="admin-card" style="padding:22px;max-width:780px">' +
                '<div style="display:flex;align-items:center;gap:16px;margin-bottom:20px">' +
                    '<div id="adminProfileAvatar" style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,#24aaf1,#7641f2);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:22px;overflow:hidden;flex-shrink:0">AD</div>' +
                    '<div>' +
                        '<div id="adminProfileName" style="font-weight:800;font-size:17px;color:#17203a">Administrator</div>' +
                        '<div id="adminProfileEmail" class="admin-muted" style="font-size:13px;margin-top:2px"></div>' +
                        '<div style="margin-top:6px"><span class="admin-badge admin">admin</span></div>' +
                    '</div>' +
                '</div>' +
                '<div class="admin-form" style="padding:0">' +
                    '<div class="admin-field full">' +
                        '<label for="profileName">Full name *</label>' +
                        '<input id="profileName" type="text" autocomplete="off" placeholder="Your full name">' +
                    '</div>' +
                    '<div class="admin-field">' +
                        '<label for="profilePhone">Phone</label>' +
                        '<input id="profilePhone" type="text" autocomplete="off" placeholder="+91 ...">' +
                    '</div>' +
                    '<div class="admin-field">' +
                        '<label for="profileEmailInput">Email (read only)</label>' +
                        '<input id="profileEmailInput" type="email" disabled>' +
                    '</div>' +
                    '<div class="admin-field full">' +
                        '<label for="profileImage">Profile image URL</label>' +
                        '<input id="profileImage" type="text" autocomplete="off" placeholder="https://...">' +
                    '</div>' +
                    '<div class="admin-form-foot">' +
                        '<span class="admin-hint" id="profileHint">Changes save to your administrator account.</span>' +
                        '<div class="admin-actions">' +
                            '<button class="admin-btn ghost" type="button" id="profileReload">Reload</button> ' +
                            '<button class="admin-btn" type="button" id="profileSave">Save profile</button>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>';

        parent.appendChild(section);

        $("profileSave").addEventListener("click", saveProfile);
        $("profileReload").addEventListener("click", function () { loadProfile(true); });
    }

    function renderProfileSummary(row) {
        var name = $("adminProfileName");
        var email = $("adminProfileEmail");
        var avatar = $("adminProfileAvatar");
        var emailInput = $("profileEmailInput");

        if (name) { name.textContent = row.name || "Administrator"; }
        if (email) { email.textContent = row.email || ""; }
        if (emailInput) { emailInput.value = row.email || ""; }

        if (avatar) {
            if (row.profile_image) {
                avatar.innerHTML = '<img src="' + esc(row.profile_image) +
                    '" alt="" style="width:100%;height:100%;object-fit:cover">';
            } else {
                avatar.textContent = initials(row.name);
            }
        }
    }

    function fillProfileForm(row) {
        if ($("profileName")) { $("profileName").value = row.name || ""; }
        if ($("profilePhone")) { $("profilePhone").value = row.phone || ""; }
        if ($("profileImage")) { $("profileImage").value = row.profile_image || ""; }
        renderProfileSummary(row);
    }

    function loadProfile(force) {
        if (profileState.loaded && !force) { return Promise.resolve(); }
        if (profileState.inFlight) { return profileState.inFlight; }

        var hint = $("profileHint");
        if (hint) { hint.textContent = "Loading profile..."; }

        profileState.inFlight = CC.api("/api/students/me").then(function (res) {
            profileState.inFlight = null;
            if (!res.ok || !res.data || res.data.success === false) {
                if (hint) { hint.textContent = "Could not load profile: " + apiMessage(res); }
                toast("Could not load profile", "err");
                return;
            }
            var row = payloadOf(res);
            if (!row || !row.id) {
                if (hint) { hint.textContent = "Could not read your profile."; }
                return;
            }
            profileState.row = row;
            profileState.loaded = true;
            fillProfileForm(row);
            if (hint) { hint.textContent = "Changes save to your administrator account."; }
        }).catch(function () {
            profileState.inFlight = null;
            if (hint) { hint.textContent = "Cannot reach the CampusConnect backend."; }
            toast("Cannot reach the CampusConnect backend", "err");
        });

        return profileState.inFlight;
    }

    function saveProfile() {
        if (profileState.saving) { return; }

        var name = $("profileName") ? $("profileName").value.trim() : "";
        var phone = $("profilePhone") ? $("profilePhone").value.trim() : "";
        var image = $("profileImage") ? $("profileImage").value.trim() : "";
        var hint = $("profileHint");

        if (!name) {
            if (hint) { hint.textContent = "Full name is required."; }
            if ($("profileName")) { $("profileName").focus(); }
            return;
        }

        profileState.saving = true;
        var btn = $("profileSave");
        var label = btn ? btn.textContent : "";
        if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }

        CC.api("/api/students/me", {
            method: "PUT",
            body: { name: name, phone: phone, profile_image: image }
        }).then(function (res) {
            profileState.saving = false;
            if (btn) { btn.disabled = false; btn.textContent = label; }

            if (!res.ok || !res.data || res.data.success === false) {
                if (hint) { hint.textContent = apiMessage(res); }
                toast(apiMessage(res), "err");
                return;
            }

            var row = payloadOf(res);
            if (row && row.id) {
                profileState.row = row;
                fillProfileForm(row);
                if (CC.mergeUser) {
                    try { CC.mergeUser(row); } catch (e) { /* keep UI going */ }
                }
            }
            if (hint) { hint.textContent = "Profile saved."; }
            toast("Profile updated", "ok");
        }).catch(function () {
            profileState.saving = false;
            if (btn) { btn.disabled = false; btn.textContent = label; }
            if (hint) { hint.textContent = "Cannot reach the CampusConnect backend."; }
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       SETTINGS
    ========================================================= */

    var settingsState = {
        loaded: false,
        inFlight: null,
        saving: false
    };

    var LANGUAGES = ["English", "Hindi"];

    function buildSettings() {
        if ($("view-settings")) { return; }
        var parent = mountPoint();
        if (!parent) { return; }

        var section = document.createElement("section");
        section.id = "view-settings";
        section.hidden = true;
        section.innerHTML =
            '<div class="admin-section-head">' +
                '<div>' +
                    '<h2>Settings</h2>' +
                    '<p>Preferences for your CampusConnect admin account</p>' +
                '</div>' +
            '</div>' +
            '<div class="admin-card" style="padding:22px;max-width:780px">' +
                '<div class="admin-form" style="padding:0">' +
                    '<label class="admin-check full" for="setNotifications">' +
                        '<input type="checkbox" id="setNotifications">' +
                        '<span><strong>Notifications</strong>' +
                        '<span class="admin-hint" style="display:block;margin-top:2px">Receive in-app notifications about campus activity.</span></span>' +
                    '</label>' +
                    '<label class="admin-check full" for="setEmailNotifications">' +
                        '<input type="checkbox" id="setEmailNotifications">' +
                        '<span><strong>Email notifications</strong>' +
                        '<span class="admin-hint" style="display:block;margin-top:2px">Also send important updates to your email address.</span></span>' +
                    '</label>' +
                    '<label class="admin-check full" for="setDarkMode">' +
                        '<input type="checkbox" id="setDarkMode">' +
                        '<span><strong>Dark mode</strong>' +
                        '<span class="admin-hint" style="display:block;margin-top:2px">Use the dark colour theme across CampusConnect.</span></span>' +
                    '</label>' +
                    '<div class="admin-field">' +
                        '<label for="setLanguage">Language</label>' +
                        '<select id="setLanguage">' +
                            LANGUAGES.map(function (lang) {
                                return '<option value="' + esc(lang) + '">' + esc(lang) + '</option>';
                            }).join("") +
                        '</select>' +
                    '</div>' +
                    '<div class="admin-form-foot">' +
                        '<span class="admin-hint" id="settingsHint">Preferences are stored on your account.</span>' +
                        '<div class="admin-actions">' +
                            '<button class="admin-btn ghost" type="button" id="settingsReload">Reload</button> ' +
                            '<button class="admin-btn" type="button" id="settingsSave">Save settings</button>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>';

        parent.appendChild(section);

        $("settingsSave").addEventListener("click", saveSettings);
        $("settingsReload").addEventListener("click", function () { loadSettings(true); });
    }

    function fillSettings(row) {
        if ($("setNotifications")) { $("setNotifications").checked = Number(row.notifications_enabled) === 1; }
        if ($("setEmailNotifications")) { $("setEmailNotifications").checked = Number(row.email_notifications) === 1; }
        if ($("setDarkMode")) { $("setDarkMode").checked = Number(row.dark_mode) === 1; }

        var lang = $("setLanguage");
        if (lang) {
            var value = row.language || "English";
            var found = false;
            for (var i = 0; i < lang.options.length; i++) {
                if (lang.options[i].value === value) { found = true; break; }
            }
            if (!found) {
                var option = document.createElement("option");
                option.value = value;
                option.textContent = value;
                lang.appendChild(option);
            }
            lang.value = value;
        }
    }

    function loadSettings(force) {
        if (settingsState.loaded && !force) { return Promise.resolve(); }
        if (settingsState.inFlight) { return settingsState.inFlight; }

        var hint = $("settingsHint");
        if (hint) { hint.textContent = "Loading settings..."; }

        settingsState.inFlight = CC.api("/api/settings").then(function (res) {
            settingsState.inFlight = null;
            if (!res.ok || !res.data || res.data.success === false) {
                if (hint) { hint.textContent = "Could not load settings: " + apiMessage(res); }
                toast("Could not load settings", "err");
                return;
            }
            var row = payloadOf(res);
            if (!row) {
                if (hint) { hint.textContent = "Could not read your settings."; }
                return;
            }
            settingsState.loaded = true;
            fillSettings(row);
            if (hint) { hint.textContent = "Preferences are stored on your account."; }
        }).catch(function () {
            settingsState.inFlight = null;
            if (hint) { hint.textContent = "Cannot reach the CampusConnect backend."; }
            toast("Cannot reach the CampusConnect backend", "err");
        });

        return settingsState.inFlight;
    }

    function saveSettings() {
        if (settingsState.saving) { return; }

        var hint = $("settingsHint");
        var body = {
            notifications_enabled: $("setNotifications") && $("setNotifications").checked ? 1 : 0,
            email_notifications: $("setEmailNotifications") && $("setEmailNotifications").checked ? 1 : 0,
            dark_mode: $("setDarkMode") && $("setDarkMode").checked ? 1 : 0,
            language: $("setLanguage") ? $("setLanguage").value : "English"
        };

        settingsState.saving = true;
        var btn = $("settingsSave");
        var label = btn ? btn.textContent : "";
        if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }

        CC.api("/api/settings", { method: "PUT", body: body }).then(function (res) {
            settingsState.saving = false;
            if (btn) { btn.disabled = false; btn.textContent = label; }

            if (!res.ok || !res.data || res.data.success === false) {
                if (hint) { hint.textContent = apiMessage(res); }
                toast(apiMessage(res), "err");
                return;
            }

            var row = payloadOf(res);
            if (row) { fillSettings(row); }

            if (CC.setTheme) {
                var wanted = body.dark_mode ? "dark" : "light";
                try {
                    if (CC.theme && CC.theme() !== wanted) { CC.setTheme(wanted); }
                } catch (e) { /* never block the save on theming */ }
            }

            if (hint) { hint.textContent = "Settings saved."; }
            toast("Settings updated", "ok");
        }).catch(function () {
            settingsState.saving = false;
            if (btn) { btn.disabled = false; btn.textContent = label; }
            if (hint) { hint.textContent = "Cannot reach the CampusConnect backend."; }
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       REGISTER
    ========================================================= */

    buildProfile();
    buildSettings();

    VIEWS.profile = { load: function () { return loadProfile(false); } };
    VIEWS.settings = { load: function () { return loadSettings(false); } };
})();
