(function () {
  "use strict";

  var client = null;
  var currentUser = null;
  var currentProfile = null;
  var selectedImageFile = null;
  var allMembers = [];
  var allPosts = [];

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHttpUrl(url) {
    if (!url) return "";
    if (/^https?:\/\//i.test(url)) return url;
    return "";
  }

  function formatDate(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (_e) {
      return "";
    }
  }

  function toast(msg) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(window.__commToastTimer);
    window.__commToastTimer = setTimeout(function () {
      el.classList.remove("show");
    }, 2600);
  }

  function showBox(id, msg, type) {
    var el = document.getElementById(id);
    if (!el) return;
    el.className = "auth-status-box " + (type === "success" ? "success" : "error");
    el.textContent = msg;
  }

  function clearBox(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.className = "auth-status-box";
    el.textContent = "";
  }

  window.switchCommTab = function (tabName) {
    document.querySelectorAll(".comm-tab-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
    });
    var tabFeed = document.getElementById("tabFeed");
    var tabMembers = document.getElementById("tabMembers");
    var tabProfile = document.getElementById("tabProfile");

    if (tabFeed) tabFeed.classList.toggle("active", tabName === "feed");
    if (tabMembers) tabMembers.classList.toggle("active", tabName === "members");
    if (tabProfile) tabProfile.classList.toggle("active", tabName === "profile");

    if (tabName === "members") loadMembers();
    if (tabName === "profile") renderMyPosts();
  };

  window.clearSelectedImage = function () {
    selectedImageFile = null;
    var input = document.getElementById("postImageInput");
    var wrap = document.getElementById("postImagePreviewWrap");
    var img = document.getElementById("postImagePreview");
    if (input) input.value = "";
    if (img) img.src = "";
    if (wrap) wrap.classList.remove("show");
  };

  function setupImagePicker() {
    var input = document.getElementById("postImageInput");
    if (!input) return;
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (!file) return;
      if (file.size > 4 * 1024 * 1024) {
        showBox("composerStatus", "Image must be smaller than 4 MB.", "error");
        window.clearSelectedImage();
        return;
      }
      clearBox("composerStatus");
      selectedImageFile = file;
      var reader = new FileReader();
      reader.onload = function (ev) {
        document.getElementById("postImagePreview").src = ev.target.result;
        document.getElementById("postImagePreviewWrap").classList.add("show");
      };
      reader.readAsDataURL(file);
    });
  }

  window.publishCommunityPost = async function () {
    if (!currentUser) {
      toast("Please Sign Up or Log In to publish a post.");
      return;
    }

    clearBox("composerStatus");
    var textEl = document.getElementById("postText");
    var btn = document.getElementById("publishPostBtn");
    var content = textEl.value.trim();

    if (!content && !selectedImageFile) {
      showBox("composerStatus", "Please write something or choose an image to post.", "error");
      return;
    }

    btn.disabled = true;
    btn.textContent = "Publishing...";

    try {
      var uploadedUrl = null;
      if (selectedImageFile) {
        var ext = (selectedImageFile.name.split(".").pop() || "jpg").replace(/[^a-zA-Z0-9]/g, "");
        var path = currentUser.id + "/" + Date.now() + "." + ext;
        var upRes = await client.storage
          .from("community-images")
          .upload(path, selectedImageFile, { upsert: false });

        if (upRes.error) {
          throw new Error("Image upload failed: " + upRes.error.message);
        }
        var pubRes = client.storage.from("community-images").getPublicUrl(path);
        uploadedUrl = pubRes.data ? pubRes.data.publicUrl : null;
      }

      var ins = await client.from("community_posts").insert({
        user_id: currentUser.id,
        content: content,
        image_url: uploadedUrl
      });

      if (ins.error) {
        throw new Error(ins.error.message);
      }

      textEl.value = "";
      window.clearSelectedImage();
      toast("Post published!");
      await loadCommunityFeed();
    } catch (err) {
      showBox("composerStatus", err.message || "Could not publish post.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Publish Post";
    }
  };

  async function loadCommunityFeed() {
    var feedEl = document.getElementById("communityFeedList");
    if (!feedEl) return;

    var res = await client
      .from("community_posts")
      .select(
        "id, user_id, content, image_url, created_at, " +
          "profiles:user_id (id, full_name, username, bio), " +
          "post_likes (user_id), " +
          "post_comments (id, user_id, parent_id, content, created_at, profiles:user_id (full_name, username))"
      )
      .order("created_at", { ascending: false });

    if (res.error) {
      feedEl.innerHTML =
        '<div class="comm-empty-state">Unable to load community feed yet. Please make sure <code>supabase_migration.sql</code> has been applied in your Supabase SQL Editor.<br><small>' +
        esc(res.error.message) +
        "</small></div>";
      allPosts = [];
      return;
    }

    allPosts = res.data || [];
    renderPostsInto(feedEl, allPosts);
    renderMyPosts();
  }

  function renderCommentsMarkup(post) {
    var comments = (post.post_comments || []).slice().sort(function (a, b) {
      return new Date(a.created_at) - new Date(b.created_at);
    });

    var topLevel = comments.filter(function (c) { return !c.parent_id; });
    var repliesByParent = {};
    comments.forEach(function (c) {
      if (c.parent_id) {
        if (!repliesByParent[c.parent_id]) repliesByParent[c.parent_id] = [];
        repliesByParent[c.parent_id].push(c);
      }
    });

    if (topLevel.length === 0) {
      return '<div style="font-size:0.82rem;color:var(--muted);">No comments yet. Start the conversation!</div>';
    }

    return topLevel
      .map(function (c) {
        var cAuthor = (c.profiles && c.profiles.full_name) || "Member";
        var canDelete = currentUser && c.user_id === currentUser.id;
        var repliesHtml = (repliesByParent[c.id] || [])
          .map(function (r) {
            var rAuthor = (r.profiles && r.profiles.full_name) || "Member";
            var canDelReply = currentUser && r.user_id === currentUser.id;
            return (
              '<div class="comm-comment-item comm-reply-item">' +
                '<div class="comm-comment-head">' +
                  "<strong>" + esc(rAuthor) + "</strong>" +
                  "<span>" + esc(formatDate(r.created_at)) + "</span>" +
                "</div>" +
                '<div class="comm-comment-text">' + esc(r.content) + "</div>" +
                (canDelReply
                  ? '<div class="comm-comment-actions"><button type="button" class="comm-mini-link danger" data-action="delete-comment" data-comment-id="' + esc(r.id) + '">Delete</button></div>'
                  : "") +
              "</div>"
            );
          })
          .join("");

        return (
          '<div class="comm-comment-item">' +
            '<div class="comm-comment-head">' +
              "<strong>" + esc(cAuthor) + "</strong>" +
              "<span>" + esc(formatDate(c.created_at)) + "</span>" +
            "</div>" +
            '<div class="comm-comment-text">' + esc(c.content) + "</div>" +
            (currentUser
              ? '<div class="comm-comment-actions">' +
                  '<button type="button" class="comm-mini-link" data-action="toggle-reply" data-post-id="' + esc(post.id) + '" data-comment-id="' + esc(c.id) + '">Reply</button>' +
                  (canDelete
                    ? '<button type="button" class="comm-mini-link danger" data-action="delete-comment" data-comment-id="' + esc(c.id) + '">Delete</button>'
                    : "") +
                "</div>" +
                '<form class="comm-comment-form reply-form" id="replyForm-' + esc(c.id) + '" data-post-id="' + esc(post.id) + '" data-parent-id="' + esc(c.id) + '" style="display:none;margin-top:8px;">' +
                  '<input type="text" maxlength="400" placeholder="Write a reply..." required />' +
                  '<button type="submit">Reply</button>' +
                "</form>"
              : "") +
            repliesHtml +
          "</div>"
        );
      })
      .join("");
  }

  function renderPostsInto(container, posts) {
    if (!container) return;
    if (!posts || posts.length === 0) {
      container.innerHTML =
        '<div class="comm-empty-state">No posts in the community yet. Be the first member to share your thoughts!</div>';
      return;
    }

    container.innerHTML = posts
      .map(function (post) {
        var prof = post.profiles || {};
        var name = prof.full_name || "Community Member";
        var username = prof.username || "member";
        var initial = name.trim().charAt(0).toUpperCase() || "M";
        var likes = post.post_likes || [];
        var userLiked = currentUser ? likes.some(function (l) { return l.user_id === currentUser.id; }) : false;
        var comments = post.post_comments || [];
        var isOwner = currentUser && post.user_id === currentUser.id;
        var imgUrl = safeHttpUrl(post.image_url);

        var commentFormHtml = currentUser
          ? '<form class="comm-comment-form" data-post-id="' + esc(post.id) + '">' +
              '<input type="text" maxlength="500" placeholder="Write a comment..." required />' +
              '<button type="submit">Post</button>' +
            "</form>"
          : '<div style="font-size:0.8rem;color:#93c5fd;padding-top:4px;"><a href="login.html?next=community.html" style="color:#f7d97e;font-weight:700;">Log in</a> or <a href="signup.html?next=community.html" style="color:#f7d97e;font-weight:700;">Sign up</a> to write a comment.</div>';

        return (
          '<article class="comm-post-card" data-post-id="' + esc(post.id) + '">' +
            '<div class="comm-post-head">' +
              '<button type="button" class="comm-author-btn" data-action="open-member" data-user-id="' + esc(post.user_id) + '">' +
                '<span class="comm-avatar">' + esc(initial) + "</span>" +
                '<span class="comm-author-meta">' +
                  "<strong>" + esc(name) + "</strong>" +
                  "<span>@" + esc(username) + "</span>" +
                "</span>" +
              "</button>" +
              '<span class="comm-post-time">' + esc(formatDate(post.created_at)) + "</span>" +
            "</div>" +
            (post.content ? '<div class="comm-post-content">' + esc(post.content) + "</div>" : "") +
            (imgUrl ? '<img class="comm-post-img" src="' + esc(imgUrl) + '" alt="Community post image" loading="lazy" />' : "") +
            '<div class="comm-post-bar">' +
              '<button type="button" class="comm-act-btn ' + (userLiked ? "liked" : "") + '" data-action="toggle-like" data-post-id="' + esc(post.id) + '" data-liked="' + (userLiked ? "1" : "0") + '">' +
                "♥ <span>" + likes.length + "</span>" +
              "</button>" +
              '<button type="button" class="comm-act-btn" data-action="toggle-comments" data-post-id="' + esc(post.id) + '">' +
                "💬 <span>" + comments.length + " Comments</span>" +
              "</button>" +
              (isOwner
                ? '<button type="button" class="comm-act-btn danger" data-action="delete-post" data-post-id="' + esc(post.id) + '">Delete</button>'
                : "") +
            "</div>" +
            '<div class="comm-comments-box" id="commentsBox-' + esc(post.id) + '">' +
              renderCommentsMarkup(post) +
              commentFormHtml +
            "</div>" +
          "</article>"
        );
      })
      .join("");
  }

  function renderMyPosts() {
    var listEl = document.getElementById("myPostsList");
    if (!listEl || !currentUser) return;
    var mine = allPosts.filter(function (p) { return p.user_id === currentUser.id; });
    if (mine.length === 0) {
      listEl.innerHTML = '<div class="comm-empty-state">You have not published any posts yet.</div>';
      return;
    }
    renderPostsInto(listEl, mine);
  }

  async function loadMembers() {
    var grid = document.getElementById("membersGrid");
    if (!grid) return;

    var res = await client
      .from("profiles")
      .select("id, full_name, username, bio, created_at")
      .order("created_at", { ascending: false });

    if (res.error) {
      grid.innerHTML = '<div class="comm-empty-state">Unable to load members list.</div>';
      return;
    }
    allMembers = res.data || [];
    renderMembersList(allMembers);
  }

  function renderMembersList(list) {
    var grid = document.getElementById("membersGrid");
    if (!grid) return;
    if (!list || list.length === 0) {
      grid.innerHTML = '<div class="comm-empty-state">No community members found yet.</div>';
      return;
    }
    grid.innerHTML = list
      .map(function (m) {
        var name = m.full_name || "Member";
        var initial = name.trim().charAt(0).toUpperCase() || "M";
        return (
          '<div class="comm-member-card">' +
            '<div style="display:flex;align-items:center;gap:12px;min-width:0;">' +
              '<span class="comm-avatar">' + esc(initial) + "</span>" +
              '<div class="comm-author-meta" style="min-width:0;">' +
                "<strong>" + esc(name) + "</strong>" +
                "<span>@" + esc(m.username || "member") + "</span>" +
              "</div>" +
            "</div>" +
            '<button type="button" class="c-action-btn c-btn-ghost" data-action="open-member" data-user-id="' + esc(m.id) + '">View</button>' +
          "</div>"
        );
      })
      .join("");
  }

  async function openMemberProfile(userId) {
    var member = allMembers.find(function (m) { return m.id === userId; });
    if (!member) {
      var res = await client
        .from("profiles")
        .select("id, full_name, username, bio")
        .eq("id", userId)
        .maybeSingle();
      member = res.data;
    }
    if (!member) return;

    var name = member.full_name || "Community Member";
    document.getElementById("modalMemberAvatar").textContent = name.trim().charAt(0).toUpperCase() || "M";
    document.getElementById("modalMemberName").textContent = name;
    document.getElementById("modalMemberUsername").textContent = "@" + (member.username || "member");
    document.getElementById("modalMemberBio").textContent = member.bio || "No bio added yet.";
    document.getElementById("memberModalOverlay").classList.add("open");
  }

  window.closeMemberModal = function () {
    document.getElementById("memberModalOverlay").classList.remove("open");
  };

  function setupMemberSearch() {
    var input = document.getElementById("memberSearchInput");
    if (!input) return;
    input.addEventListener("input", function () {
      var q = input.value.trim().toLowerCase();
      if (!q) {
        renderMembersList(allMembers);
        return;
      }
      var filtered = allMembers.filter(function (m) {
        var name = (m.full_name || "").toLowerCase();
        var uname = (m.username || "").toLowerCase();
        return name.indexOf(q) !== -1 || uname.indexOf(q) !== -1;
      });
      renderMembersList(filtered);
    });
  }

  function setupProfileForm() {
    var form = document.getElementById("profileForm");
    if (!form || !currentUser) return;

    if (currentProfile) {
      document.getElementById("profFullName").value = currentProfile.full_name || "";
      document.getElementById("profUsername").value = currentProfile.username || "";
      document.getElementById("profBio").value = currentProfile.bio || "";
    }

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      clearBox("profileStatus");

      var fullName = document.getElementById("profFullName").value.trim();
      var username = document.getElementById("profUsername").value.trim().toLowerCase();
      var bio = document.getElementById("profBio").value.trim();
      var btn = document.getElementById("saveProfileBtn");

      if (fullName.length < 2) {
        showBox("profileStatus", "Full name must be at least 2 characters.", "error");
        return;
      }
      if (!/^[a-z0-9_]{3,24}$/.test(username)) {
        showBox("profileStatus", "Username must be 3–24 characters using only lowercase letters, numbers, or underscores.", "error");
        return;
      }

      btn.disabled = true;
      btn.textContent = "Saving...";

      try {
        var res = await client
          .from("profiles")
          .update({
            full_name: fullName,
            username: username,
            bio: bio
          })
          .eq("id", currentUser.id)
          .select("id, full_name, username, bio, avatar_url")
          .single();

        if (res.error) {
          showBox("profileStatus", res.error.message, "error");
          return;
        }

        currentProfile = res.data;
        document.getElementById("commWelcomeName").textContent = currentProfile.full_name || "Reader";
        await client.auth.updateUser({
          data: { full_name: fullName, username: username }
        });

        showBox("profileStatus", "Profile updated successfully!", "success");
        toast("Profile saved!");
        await loadCommunityFeed();
      } catch (err) {
        showBox("profileStatus", err.message || "Unable to update profile.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Save Profile";
      }
    });
  }

  function setupDelegatedActions() {
    document.addEventListener("click", async function (e) {
      var target = e.target.closest("[data-action]");
      if (!target) return;

      var action = target.getAttribute("data-action");
      var postId = target.getAttribute("data-post-id");
      var commentId = target.getAttribute("data-comment-id");
      var userId = target.getAttribute("data-user-id");

      if (action === "open-member" && userId) {
        openMemberProfile(userId);
      } else if (action === "toggle-comments" && postId) {
        var card = target.closest(".comm-post-card");
        var box = card ? card.querySelector(".comm-comments-box") : document.getElementById("commentsBox-" + postId);
        if (box) box.classList.toggle("open");
      } else if (action === "toggle-reply" && commentId) {
        if (!currentUser) {
          toast("Please Sign Up or Log In to reply.");
          return;
        }
        var cardEl = target.closest(".comm-post-card");
        var rForm = cardEl ? cardEl.querySelector("#replyForm-" + commentId) : document.getElementById("replyForm-" + commentId);
        if (rForm) {
          rForm.style.display = rForm.style.display === "none" ? "flex" : "none";
        }
      } else if (action === "toggle-like" && postId) {
        if (!currentUser) {
          toast("Please Sign Up or Log In to like posts.");
          return;
        }
        var isLiked = target.getAttribute("data-liked") === "1";
        target.disabled = true;
        if (isLiked) {
          await client.from("post_likes").delete().eq("post_id", postId).eq("user_id", currentUser.id);
        } else {
          await client.from("post_likes").insert({ post_id: postId, user_id: currentUser.id });
        }
        await loadCommunityFeed();
      } else if (action === "delete-post" && postId) {
        if (!currentUser) return;
        if (!window.confirm("Delete this post?")) return;
        var delPost = await client
          .from("community_posts")
          .delete()
          .eq("id", postId)
          .eq("user_id", currentUser.id);
        if (delPost.error) {
          toast("Could not delete post: " + delPost.error.message);
        } else {
          toast("Post deleted.");
          await loadCommunityFeed();
        }
      } else if (action === "delete-comment" && commentId) {
        if (!currentUser) return;
        var delCom = await client
          .from("post_comments")
          .delete()
          .eq("id", commentId)
          .eq("user_id", currentUser.id);
        if (delCom.error) {
          toast("Could not delete comment: " + delCom.error.message);
        } else {
          toast("Comment deleted.");
          await loadCommunityFeed();
        }
      }
    });

    document.addEventListener("submit", async function (e) {
      var form = e.target.closest(".comm-comment-form");
      if (!form) return;
      e.preventDefault();

      if (!currentUser) {
        toast("Please Sign Up or Log In to comment.");
        return;
      }

      var postId = form.getAttribute("data-post-id");
      var parentId = form.getAttribute("data-parent-id") || null;
      var input = form.querySelector("input");
      var btn = form.querySelector("button");
      var text = input ? input.value.trim() : "";

      if (!text || !postId) return;

      btn.disabled = true;
      var ins = await client.from("post_comments").insert({
        post_id: postId,
        user_id: currentUser.id,
        parent_id: parentId,
        content: text
      });
      btn.disabled = false;

      if (ins.error) {
        toast("Comment failed: " + ins.error.message);
        return;
      }

      input.value = "";
      await loadCommunityFeed();
      document.querySelectorAll('#commentsBox-' + postId + ', .comm-post-card[data-post-id="' + postId + '"] .comm-comments-box').forEach(function (box) {
        box.classList.add("open");
      });
    });
  }

  async function initCommunityPage() {
    client = window.getSupabaseClient();
    if (!client) {
      document.getElementById("communityFeedList").innerHTML =
        '<div class="comm-empty-state">Supabase is not configured. Please check supabase-config.js.</div>';
      return;
    }

    var res = await client.auth.getSession();
    var session = res.data ? res.data.session : null;
    currentUser = session && session.user ? session.user : null;

    var bannerActions = document.getElementById("commBannerActions");
    var composerBox = document.getElementById("commComposerBox");
    var guestNote = document.getElementById("commGuestNote");
    var profileGuestView = document.getElementById("profileGuestView");
    var profileMemberView = document.getElementById("profileMemberView");

    if (currentUser) {
      if (typeof window.fetchCurrentProfile === "function") {
        currentProfile = await window.fetchCurrentProfile(client, currentUser);
      }
      var welcomeName =
        (currentProfile && currentProfile.full_name) ||
        (currentUser.user_metadata && currentUser.user_metadata.full_name) ||
        currentUser.email.split("@")[0];
      document.getElementById("commWelcomeName").textContent = welcomeName;

      if (composerBox) composerBox.style.display = "block";
      if (guestNote) guestNote.style.display = "none";
      if (profileGuestView) profileGuestView.style.display = "none";
      if (profileMemberView) profileMemberView.style.display = "block";
      if (bannerActions) {
        bannerActions.innerHTML =
          '<button type="button" class="nav-pill nav-pill-ghost" onclick="switchCommTab(\'profile\')">My Profile</button>' +
          '<button type="button" class="nav-pill nav-pill-ghost" onclick="logoutUser()">Logout</button>';
      }
      setupImagePicker();
      setupProfileForm();
    } else {
      document.getElementById("commWelcomeName").textContent = "Reader";
      if (composerBox) composerBox.style.display = "none";
      if (guestNote) guestNote.style.display = "flex";
      if (profileGuestView) profileGuestView.style.display = "block";
      if (profileMemberView) profileMemberView.style.display = "none";
      if (bannerActions) {
        bannerActions.innerHTML =
          '<a href="signup.html?next=community.html" class="nav-signup-white">Sign Up</a>' +
          '<a href="login.html?next=community.html" class="nav-pill nav-pill-ghost">Log In</a>';
      }
    }

    setupMemberSearch();
    setupDelegatedActions();

    if (window.location.hash === "#profile") {
      window.switchCommTab("profile");
    }

    await loadCommunityFeed();
  }

  document.addEventListener("DOMContentLoaded", initCommunityPage);
})();