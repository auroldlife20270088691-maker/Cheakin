(function () {
  "use strict";

  function escapeText(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getSafeNextUrl(defaultUrl) {
    var params = new URLSearchParams(window.location.search);
    var next = params.get("next");
    if (!next) return defaultUrl;
    var allowed = ["community.html", "index.html", "community.html#profile"];
    if (allowed.indexOf(next) !== -1) return next;
    return defaultUrl;
  }

  function showStatus(boxId, message, type) {
    var box = document.getElementById(boxId);
    if (!box) return;
    box.className = "auth-status-box " + (type === "success" ? "success" : "error");
    box.textContent = message;
  }

  function clearStatus(boxId) {
    var box = document.getElementById(boxId);
    if (!box) return;
    box.className = "auth-status-box";
    box.textContent = "";
  }

  function notifyToast(msg) {
    var toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(window.__authToastTimer);
    window.__authToastTimer = setTimeout(function () {
      toast.classList.remove("show");
    }, 2600);
  }

  async function fetchCurrentProfile(client, user) {
    if (!client || !user) return null;
    try {
      var res = await client
        .from("profiles")
        .select("id, username, full_name, bio, avatar_url")
        .eq("id", user.id)
        .maybeSingle();

      if (res.data) return res.data;

      var meta = user.user_metadata || {};
      var fallbackName = meta.full_name || meta.name || (user.email ? user.email.split("@")[0] : "Reader");
      var rawUsername = (meta.username || fallbackName).toLowerCase().replace(/[^a-z0-9_]/g, "");
      if (rawUsername.length < 3) rawUsername = "reader_" + user.id.slice(0, 6);

      var upsertRes = await client
        .from("profiles")
        .upsert(
          {
            id: user.id,
            full_name: fallbackName,
            username: rawUsername
          },
          { onConflict: "id" }
        )
        .select("id, username, full_name, bio, avatar_url")
        .maybeSingle();

      return upsertRes.data || {
        id: user.id,
        full_name: fallbackName,
        username: rawUsername
      };
    } catch (_err) {
      return null;
    }
  }

  function renderHeaderAuth(session, profile) {
    var mount = document.getElementById("navAuthLeft");
    if (!mount) return;

    if (!session || !session.user) {
      mount.innerHTML = '<a href="signup.html" class="nav-signup-white">Sign Up</a>';
      return;
    }

    var meta = session.user.user_metadata || {};
    var displayName = (profile && profile.full_name) || meta.full_name || meta.name || session.user.email.split("@")[0];
    var username = (profile && profile.username) || meta.username || "member";
    var initial = displayName.trim().charAt(0).toUpperCase() || "U";

    mount.innerHTML =
      '<div class="nav-user-wrap" id="navUserWrap">' +
        '<button type="button" class="nav-user-btn" id="navUserBtn" aria-expanded="false">' +
          '<span class="nav-user-avatar">' + escapeText(initial) + "</span>" +
          '<span class="nav-user-label">' + escapeText(displayName) + "</span>" +
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>' +
        "</button>" +
        '<div class="nav-user-dropdown" id="navUserDropdown">' +
          '<div class="nav-dd-head">' +
            "<strong>" + escapeText(displayName) + "</strong>" +
            "<span>@" + escapeText(username) + "</span>" +
          "</div>" +
          '<a href="community.html" class="nav-dd-item">Community</a>' +
          '<a href="community.html#profile" class="nav-dd-item">My Profile</a>' +
          '<button type="button" class="nav-dd-item nav-dd-logout" id="navLogoutBtn">Logout</button>' +
        "</div>" +
      "</div>";

    var btn = document.getElementById("navUserBtn");
    var dd = document.getElementById("navUserDropdown");
    var logoutBtn = document.getElementById("navLogoutBtn");

    if (btn && dd) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var isOpen = dd.classList.toggle("open");
        btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", async function () {
        await window.logoutUser();
      });
    }
  }

  document.addEventListener("click", function () {
    var dd = document.getElementById("navUserDropdown");
    var btn = document.getElementById("navUserBtn");
    if (dd && dd.classList.contains("open")) {
      dd.classList.remove("open");
      if (btn) btn.setAttribute("aria-expanded", "false");
    }
  });

  window.logoutUser = async function () {
    var client = window.getSupabaseClient();
    if (!client) return;
    await client.auth.signOut();
    renderHeaderAuth(null, null);
    notifyToast("Logged out successfully.");
    if (window.location.pathname.indexOf("community.html") !== -1) {
      window.location.href = "index.html";
    }
  };

  window.handleCommunityNavigation = async function () {
    var client = window.getSupabaseClient();
    if (!client) {
      window.location.href = "login.html?next=community.html";
      return;
    }
    var res = await client.auth.getSession();
    if (res.data && res.data.session) {
      window.location.href = "community.html";
    } else {
      window.location.href = "login.html?next=community.html";
    }
  };

  async function initAuthPages() {
    var client = window.getSupabaseClient();
    var nextUrl = getSafeNextUrl("index.html");

    var nextParam = new URLSearchParams(window.location.search).get("next");
    if (nextParam) {
      var toLogin = document.getElementById("switchToLoginLink");
      var toSignup = document.getElementById("switchToSignupLink");
      if (toLogin) toLogin.href = "login.html?next=" + encodeURIComponent(nextParam);
      if (toSignup) toSignup.href = "signup.html?next=" + encodeURIComponent(nextParam);
    }

    var signupForm = document.getElementById("signupForm");
    if (signupForm) {
      signupForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        clearStatus("signupStatus");

        if (!client) {
          showStatus("signupStatus", "Supabase client could not initialize. Check your internet connection.", "error");
          return;
        }

        var fullName = document.getElementById("signupFullName").value.trim();
        var username = document.getElementById("signupUsername").value.trim().toLowerCase();
        var email = document.getElementById("signupEmail").value.trim();
        var password = document.getElementById("signupPassword").value;
        var confirmPassword = document.getElementById("signupConfirmPassword").value;
        var submitBtn = document.getElementById("signupSubmitBtn");

        if (fullName.length < 2) {
          showStatus("signupStatus", "Please enter your full name.", "error");
          return;
        }
        if (!/^[a-z0-9_]{3,24}$/.test(username)) {
          showStatus("signupStatus", "Username must be 3–24 characters using only lowercase letters, numbers, or underscores.", "error");
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          showStatus("signupStatus", "Please enter a valid email address.", "error");
          return;
        }
        if (password.length < 6) {
          showStatus("signupStatus", "Password must be at least 6 characters.", "error");
          return;
        }
        if (password !== confirmPassword) {
          showStatus("signupStatus", "Passwords do not match.", "error");
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Creating Account...";

        try {
          var redirectTo = window.location.origin + "/" + getSafeNextUrl("community.html");
          var signUpRes = await client.auth.signUp({
            email: email,
            password: password,
            options: {
              emailRedirectTo: redirectTo,
              data: {
                full_name: fullName,
                username: username
              }
            }
          });

          if (signUpRes.error) {
            showStatus("signupStatus", signUpRes.error.message, "error");
            return;
          }

          if (signUpRes.data && signUpRes.data.session) {
            await fetchCurrentProfile(client, signUpRes.data.user);
            showStatus("signupStatus", "Account created! Redirecting...", "success");
            setTimeout(function () {
              window.location.href = getSafeNextUrl("community.html");
            }, 650);
          } else {
            showStatus(
              "signupStatus",
              "Account created! Please check your email inbox to confirm your email address, then log in.",
              "success"
            );
            signupForm.reset();
          }
        } catch (err) {
          showStatus("signupStatus", err.message || "Unable to create account.", "error");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Create Free Account";
        }
      });

      var googleSignupBtn = document.getElementById("googleAuthBtn");
      if (googleSignupBtn) {
        googleSignupBtn.addEventListener("click", async function () {
          clearStatus("signupStatus");
          if (!client) {
            showStatus("signupStatus", "Supabase client could not initialize.", "error");
            return;
          }
          var redirectUrl = window.location.origin + "/" + getSafeNextUrl("community.html");
          var oauth = await client.auth.signInWithOAuth({
            provider: "google",
            options: { redirectTo: redirectUrl }
          });
          if (oauth.error) {
            showStatus("signupStatus", oauth.error.message, "error");
          }
        });
      }
    }

    var loginForm = document.getElementById("loginForm");
    var forgotForm = document.getElementById("forgotForm");
    var resetForm = document.getElementById("resetForm");

    function switchLoginView(mode) {
      if (!loginForm || !forgotForm || !resetForm) return;
      loginForm.style.display = mode === "login" ? "flex" : "none";
      forgotForm.style.display = mode === "forgot" ? "flex" : "none";
      resetForm.style.display = mode === "reset" ? "flex" : "none";

      var titleEl = document.getElementById("loginHeading");
      var subEl = document.getElementById("loginSubtext");
      var googleSection = document.getElementById("googleLoginSection");
      if (googleSection) googleSection.style.display = mode === "login" ? "block" : "none";

      if (mode === "forgot") {
        if (titleEl) titleEl.textContent = "Forgot Password";
        if (subEl) subEl.textContent = "Enter your email to receive a password reset link.";
      } else if (mode === "reset") {
        if (titleEl) titleEl.textContent = "Reset Password";
        if (subEl) subEl.textContent = "Choose a new password for your account.";
      } else {
        if (titleEl) titleEl.textContent = "Welcome Back";
        if (subEl) subEl.textContent = "Log in to access the community and your account.";
      }
      clearStatus("loginStatus");
    }

    if (loginForm) {
      var showForgotBtn = document.getElementById("showForgotBtn");
      var backToLoginBtn = document.getElementById("backToLoginBtn");
      if (showForgotBtn) showForgotBtn.addEventListener("click", function () { switchLoginView("forgot"); });
      if (backToLoginBtn) backToLoginBtn.addEventListener("click", function () { switchLoginView("login"); });

      if (new URLSearchParams(window.location.search).get("mode") === "reset") {
        switchLoginView("reset");
      }

      if (client) {
        client.auth.onAuthStateChange(function (event) {
          if (event === "PASSWORD_RECOVERY") {
            switchLoginView("reset");
          }
        });
      }

      loginForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        clearStatus("loginStatus");
        if (!client) {
          showStatus("loginStatus", "Supabase client could not initialize.", "error");
          return;
        }

        var email = document.getElementById("loginEmail").value.trim();
        var password = document.getElementById("loginPassword").value;
        var btn = document.getElementById("loginSubmitBtn");

        if (!email || !password) {
          showStatus("loginStatus", "Please enter your email and password.", "error");
          return;
        }

        btn.disabled = true;
        btn.textContent = "Logging in...";
        try {
          var res = await client.auth.signInWithPassword({ email: email, password: password });
          if (res.error) {
            showStatus("loginStatus", res.error.message, "error");
            return;
          }
          await fetchCurrentProfile(client, res.data.user);
          showStatus("loginStatus", "Login successful! Redirecting...", "success");
          setTimeout(function () {
            window.location.href = nextUrl;
          }, 450);
        } catch (err) {
          showStatus("loginStatus", err.message || "Unable to log in.", "error");
        } finally {
          btn.disabled = false;
          btn.textContent = "Log In";
        }
      });

      if (forgotForm) {
        forgotForm.addEventListener("submit", async function (e) {
          e.preventDefault();
          clearStatus("loginStatus");
          if (!client) {
            showStatus("loginStatus", "Supabase client could not initialize.", "error");
            return;
          }
          var email = document.getElementById("forgotEmail").value.trim();
          var btn = document.getElementById("forgotSubmitBtn");
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            showStatus("loginStatus", "Please enter a valid email address.", "error");
            return;
          }
          btn.disabled = true;
          btn.textContent = "Sending...";
          try {
            var res = await client.auth.resetPasswordForEmail(email, {
              redirectTo: window.location.origin + "/login.html?mode=reset"
            });
            if (res.error) {
              showStatus("loginStatus", res.error.message, "error");
            } else {
              showStatus("loginStatus", "Password reset link sent! Please check your email.", "success");
            }
          } finally {
            btn.disabled = false;
            btn.textContent = "Send Reset Link";
          }
        });
      }

      if (resetForm) {
        resetForm.addEventListener("submit", async function (e) {
          e.preventDefault();
          clearStatus("loginStatus");
          if (!client) {
            showStatus("loginStatus", "Supabase client could not initialize.", "error");
            return;
          }
          var newPw = document.getElementById("resetPassword").value;
          var confirmPw = document.getElementById("resetConfirmPassword").value;
          var btn = document.getElementById("resetSubmitBtn");

          if (newPw.length < 6) {
            showStatus("loginStatus", "Password must be at least 6 characters.", "error");
            return;
          }
          if (newPw !== confirmPw) {
            showStatus("loginStatus", "Passwords do not match.", "error");
            return;
          }

          btn.disabled = true;
          btn.textContent = "Updating...";
          try {
            var res = await client.auth.updateUser({ password: newPw });
            if (res.error) {
              showStatus("loginStatus", res.error.message, "error");
            } else {
              showStatus("loginStatus", "Password updated successfully! Redirecting...", "success");
              setTimeout(function () {
                window.location.href = nextUrl;
              }, 800);
            }
          } finally {
            btn.disabled = false;
            btn.textContent = "Update Password";
          }
        });
      }

      var googleLoginBtn = document.getElementById("googleAuthBtn");
      if (googleLoginBtn) {
        googleLoginBtn.addEventListener("click", async function () {
          clearStatus("loginStatus");
          if (!client) {
            showStatus("loginStatus", "Supabase client could not initialize.", "error");
            return;
          }
          var redirectUrl = window.location.origin + "/" + nextUrl;
          var oauth = await client.auth.signInWithOAuth({
            provider: "google",
            options: { redirectTo: redirectUrl }
          });
          if (oauth.error) {
            showStatus("loginStatus", oauth.error.message, "error");
          }
        });
      }
    }
  }

  async function initSessionHeader() {
    var yearEl = document.getElementById("year");
    if (yearEl && !yearEl.textContent) {
      yearEl.textContent = new Date().getFullYear();
    }

    var client = window.getSupabaseClient();
    if (!client) {
      renderHeaderAuth(null, null);
      return;
    }

    var res = await client.auth.getSession();
    var session = res.data ? res.data.session : null;
    if (session && session.user) {
      var profile = await fetchCurrentProfile(client, session.user);
      renderHeaderAuth(session, profile);
    } else {
      renderHeaderAuth(null, null);
    }

    client.auth.onAuthStateChange(async function (_event, updatedSession) {
      if (updatedSession && updatedSession.user) {
        var prof = await fetchCurrentProfile(client, updatedSession.user);
        renderHeaderAuth(updatedSession, prof);
      } else {
        renderHeaderAuth(null, null);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    initSessionHeader();
    initAuthPages();
  });

  window.fetchCurrentProfile = fetchCurrentProfile;
})();