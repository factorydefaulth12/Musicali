/* Acoulys real social layer: Supabase posts, storage, likes, follows, comments and view counts. */
(() => {
  const $ = id => document.getElementById(id);
  const client = window.acoulysSupabase || window.acoulysAuth?.client;
  if (!client) {
    console.error("Acoulys social layer could not find its Supabase client.");
    return;
  }
  let signedInUser = null;
  let remotePosts = [];
  let followedIds = new Set();
  let friendIds = new Set();
  let busy = false;
  let pendingPublish = null;
  const avatarUrlCache = new Map();
  async function withAvatar(profile) {
    if (!profile) return profile;
    if (!profile.avatar_path) return { ...profile, avatar_url: "" };
    const cached = avatarUrlCache.get(profile.avatar_path);
    if (cached && cached.expires > Date.now()) return { ...profile, avatar_url: cached.url };
    const { data, error } = await client.storage.from("musicali-media").createSignedUrl(profile.avatar_path, 3300);
    if (error) { console.warn("Could not load profile photo:", error.message); return { ...profile, avatar_url: "" }; }
    const url = data?.signedUrl || "";
    avatarUrlCache.set(profile.avatar_path, { url, expires: Date.now() + 3000000 });
    return { ...profile, avatar_url: url };
  }
  async function withAvatars(profiles) { return Promise.all((profiles || []).map(withAvatar)); }
  function avatarMarkup(profile, name, extraClass = "") {
    const url = profile?.avatar_url || "";
    const fallback = escape((String(name || "A").trim()[0] || "A").toUpperCase());
    return '<span class="avatar ' + escape(extraClass) + '">' + (url ? '<img src="' + escape(url) + '" alt="" loading="lazy">' : fallback) + '</span>';
  }
  const socialStyle = document.createElement("style");
  socialStyle.textContent = ".social-media{margin-top:12px;min-width:0}.social-media img{width:100%;max-height:640px;object-fit:contain;border-radius:12px;background:#09070f}.social-media video{display:block;width:100%;max-height:640px;border-radius:12px;background:#09070f}.social-text-post{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;padding:16px 2px;font-family:Georgia,serif;font-size:16px}.social-post .post-actions{align-items:center;flex-wrap:wrap}.social-post .post-actions button{padding:4px 0}.social-post .post-actions button:hover{color:var(--accent2)}";
  document.head.appendChild(socialStyle);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
  const short = n => {
    const value = Number(n || 0);
    if (value >= 1000000) return (value / 1000000).toFixed(value >= 10000000 ? 0 : 1).replace(/\.0$/, "") + "M";
    if (value >= 1000) return (value / 1000).toFixed(value >= 10000 ? 0 : 1).replace(/\.0$/, "") + "K";
    return String(value);
  };
  function say(message) {
    if (typeof window.toast === "function") window.toast(message);
    else {
      const el = $("toast");
      if (el) { el.textContent = message; el.style.display = "block"; }
      else console.info(message);
    }
  }
  function dateLabel(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Recently" : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  function currentFilter() {
    return document.querySelector("[data-filter].active")?.dataset.filter || "All";
  }
  function kindMatches(post, filter) {
    if (filter === "All") return true;
    if (filter === "Following") return followedIds.has(post.user_id);
    if (filter === "Friends") return friendIds.has(post.user_id);
    if (filter === "Video") return post.media_type === "video";
    if (filter === "Audio") return post.media_type === "audio";
    if (filter === "Photo") return post.media_type === "image";
    if (filter === "Blog") return post.media_type === "text";
    return true;
  }
  async function ensureProfile(user) {
    const meta = user.user_metadata || {};
    const { data: profile, error } = await client.from("profiles").select("id,username,display_name,bio,avatar_path").eq("id", user.id).maybeSingle();
    if (error) throw error;
    if (!profile) {
      let base = (meta.preferred_name || meta.display_name || user.email?.split("@")[0] || "creator").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 15);
      if (base.length < 3) base = "user";
      const username = base + "_" + user.id.replace(/-/g, "").slice(0, 5);
      const result = await client.from("profiles").upsert({ id: user.id, username, display_name: meta.preferred_name || meta.display_name || base }, { onConflict: "id" });
      if (result.error) throw result.error;
    } else if (!profile.display_name && (meta.preferred_name || meta.display_name)) {
      const result = await client.from("profiles").update({ display_name: meta.preferred_name || meta.display_name }).eq("id", user.id);
      if (result.error) throw result.error;
    }
  }
  async function loadSocialData() {
    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError) throw authError;
    signedInUser = authData?.user || null;
    if (signedInUser) connectSocialRealtime(signedInUser.id);
    if (!signedInUser) {
      renderSignedOut();
      return;
    }

    // The feed's core query intentionally avoids PostgREST relationship joins.
    // A broken/missing optional relationship must not blank the entire feed.
    try {
      await ensureProfile(signedInUser);
    } catch (profileError) {
      console.warn("Acoulys profile setup needs attention; continuing feed load:", profileError);
    }
    const { data, error } = await client.from("posts")
      .select("id,user_id,caption,media_path,media_type,visibility,view_count,created_at")
      .order("created_at", { ascending: false }).limit(100); // RLS returns public, follower-only and own posts the viewer may access.
    if (error) throw error;
    remotePosts = (data || []).map(post => ({
      ...post,
      view_count: Number(post.view_count || 0),
      profiles: { username: "creator", display_name: "Creator" },
      likes: [{ count: 0 }],
      comments: [{ count: 0 }]
    }));

    // Enrichment is deliberately best-effort. A count or profile lookup error
    // should be logged clearly, but must not turn a readable feed into an error page.
    const authorIdsForProfiles = [...new Set(remotePosts.map(p => p.user_id).filter(Boolean))];
    const postIdsForCounts = remotePosts.map(p => p.id);
    try {
      if (authorIdsForProfiles.length) {
        const { data: profileRows, error: profilesError } = await client.from("profiles")
          .select("id,username,display_name,avatar_path").in("id", authorIdsForProfiles);
        if (profilesError) throw profilesError;
        const profilesWithAvatars = await withAvatars(profileRows || []);
        const profileMap = new Map(profilesWithAvatars.map(profile => [profile.id, profile]));
        remotePosts.forEach(post => { post.profiles = profileMap.get(post.user_id) || post.profiles; });
      }
      if (postIdsForCounts.length) {
        const [likesResult, commentsResult] = await Promise.all([
          client.from("likes").select("post_id").in("post_id", postIdsForCounts),
          client.from("comments").select("post_id").in("post_id", postIdsForCounts)
        ]);
        if (likesResult.error) throw likesResult.error;
        if (commentsResult.error) throw commentsResult.error;
        const likesCounts = {}, commentsCounts = {};
        (likesResult.data || []).forEach(row => { likesCounts[row.post_id] = (likesCounts[row.post_id] || 0) + 1; });
        (commentsResult.data || []).forEach(row => { commentsCounts[row.post_id] = (commentsCounts[row.post_id] || 0) + 1; });
        remotePosts.forEach(post => {
          post.likes = [{ count: likesCounts[post.id] || 0 }];
          post.comments = [{ count: commentsCounts[post.id] || 0 }];
        });
      }
    } catch (enrichmentError) {
      console.warn("Acoulys feed loaded, but profile/like/comment details could not be refreshed:", enrichmentError);
    }
    followedIds = new Set();
    friendIds = new Set();
    // Following data is optional UI enrichment. Missing policies/tables must not
    // prevent the public posts themselves from rendering.
    try {
      if (authorIdsForProfiles.length) {
        const [followingRes, followerRes, mutualRes] = await Promise.all([
          client.from("follows").select("following_id").eq("follower_id", signedInUser.id).in("following_id", authorIdsForProfiles),
          client.from("follows").select("following_id").in("following_id", authorIdsForProfiles),
          client.from("follows").select("follower_id").in("follower_id", authorIdsForProfiles).eq("following_id", signedInUser.id)
        ]);
        if (followingRes.error) throw followingRes.error;
        if (followerRes.error) throw followerRes.error;
        if (mutualRes.error) throw mutualRes.error;
        (followingRes.data || []).forEach(row => followedIds.add(row.following_id));
        // A friend is a mutual follow, not simply someone who follows you.
        (mutualRes.data || []).forEach(row => {
          if (followedIds.has(row.follower_id)) friendIds.add(row.follower_id);
        });
        const followerCounts = {};
        (followerRes.data || []).forEach(row => { followerCounts[row.following_id] = (followerCounts[row.following_id] || 0) + 1; });
        remotePosts.forEach(post => { post.followers_count = followerCounts[post.user_id] || 0; });
      }
    } catch (followError) {
      console.warn("Acoulys feed loaded without follow details:", followError);
    }
    // Viewer-specific like state is also optional. Counts and posts are already loaded.
    try {
      if (postIdsForCounts.length) {
        const { data: likes, error: likesError } = await client.from("likes").select("post_id").eq("user_id", signedInUser.id).in("post_id", postIdsForCounts);
        if (likesError) throw likesError;
        const likedIds = new Set((likes || []).map(row => row.post_id));
        remotePosts.forEach(post => { post.viewer_liked = likedIds.has(post.id); });
      }
    } catch (viewerLikesError) {
      console.warn("Acoulys feed loaded without your like state:", viewerLikesError);
    }
    await renderSocialFeed();
    try {
      await renderOwnStats();
    } catch (statsError) {
      console.warn("Acoulys feed loaded, but profile stats failed:", statsError);
    }
  }
  function renderSignedOut() {
    const feed = $("feed");
    if (feed) feed.innerHTML = '<div class="empty"><h3>Sign in to join the community</h3><p>Published posts, likes, follows and view counts are tied to real accounts.</p><button class="gradient-btn" id="socialSignIn">Sign in</button></div>';
    $("socialSignIn")?.addEventListener("click", () => window.acoulysAuth?.open());
  }
  async function mediaUrl(post) {
    if (!post.media_path || post.media_type === "text") return "";
    const { data, error } = await client.storage.from("musicali-media").createSignedUrl(post.media_path, 3600);
    if (error) {
      console.warn("Could not make a view URL for post media", post.id, error.message);
      return "";
    }
    return data?.signedUrl || "";
  }
  function postScore(post, index) {
    const ageHours = Math.max(0, (Date.now() - new Date(post.created_at).getTime()) / 3600000);
    const likes = Number(post.likes?.[0]?.count || 0);
    const views = Number(post.view_count || 0);
    const creatorAffinity = followedIds.has(post.user_id) ? 2.5 : 0;
    const freshness = 2 / (1 + ageHours / 24);
    const popularity = Math.log1p(likes) * 0.7 + Math.log1p(views) * 0.12;
    const exploration = ((String(post.id).charCodeAt(0) || 0) % 10) / 100;
    return creatorAffinity + freshness + popularity + exploration - index * 0.0001;
  }
  async function renderSocialFeed() {
    const feed = $("feed");
    if (!feed) return;
    const filter = currentFilter();
    let posts = remotePosts.filter(post => kindMatches(post, filter));
    if (filter === "All") {
      posts = posts.map((post, index) => ({ post, score: postScore(post, index) }))
        .sort((a, b) => b.score - a.score).map(entry => entry.post);
      // Small diversity pass: avoid long runs of the same media type.
      const diversified = [];
      const remaining = posts.slice();
      while (remaining.length) {
        let index = 0;
        if (diversified.length >= 2) {
          const lastKind = diversified[diversified.length - 1].media_type;
          const previousKind = diversified[diversified.length - 2].media_type;
          if (lastKind === previousKind) {
            const alternative = remaining.findIndex(p => p.media_type !== lastKind);
            if (alternative > 0) index = alternative;
          }
        }
        diversified.push(remaining.splice(index, 1)[0]);
      }
      posts = diversified;
    }
    if (!posts.length) {
      feed.innerHTML = '<div class="empty"><div style="font-size:34px;margin-bottom:8px">✦</div><strong>No community posts yet.</strong><p>Publish your first real post. It will be saved to Acoulys, not just this browser.</p><button class="gradient-btn" id="socialCreate">＋ Create a post</button></div>';
      $("socialCreate")?.addEventListener("click", () => window.openStudio ? window.openStudio("Create a video or photo") : document.querySelector('[data-page="Create"]')?.click());
      return;
    }
    const signedUrls = await Promise.all(posts.map(post => mediaUrl(post).catch(error => {
      console.warn("Acoulys could not prepare media URL for post:", post.id, error);
      return "";
    })));
    const cards = posts.map((post, i) => {
      const profile = Array.isArray(post.profiles) ? post.profiles[0] : post.profiles;
      const name = profile?.display_name || profile?.username || "Acoulys creator";
      const username = profile?.username ? "@" + profile.username : "@creator";
      const likes = Number(post.likes?.[0]?.count || 0);
      const comments = Number(post.comments?.[0]?.count || 0);
      const views = Number(post.view_count || 0);
      const isOwn = post.user_id === signedInUser?.id;
      const isFollowing = followedIds.has(post.user_id);
      const isLiked = !!post.viewer_liked;
      const url = signedUrls[i];
      let content = "";
      if (post.media_type === "text") {
        content = '<div class="social-text-post">' + escape(post.caption || "") + '</div>';
      } else if (url && post.media_type === "image") {
        content = '<img loading="lazy" src="' + escape(url) + '" alt="Post by ' + escape(name) + '">';
      } else if (url && post.media_type === "video") {
        content = '<video loading="lazy" src="' + escape(url) + '" controls playsinline preload="metadata" data-watch-post="' + post.id + '"></video>';
      } else if (url && post.media_type === "audio") {
        content = '<audio src="' + escape(url) + '" controls style="width:100%"></audio>';
      } else {
        content = '<div class="notice">This post’s media could not be loaded. The post is still saved on Acoulys.</div>';
      }
      return '<article class="post social-post" data-post-id="' + post.id + '"><div class="post-body">' +
        '<div class="creator">' + avatarMarkup(profile, name) + '<div class="creator-info"><strong>' + escape(name) + '</strong><small>' + escape(username) + ' · ' + dateLabel(post.created_at) + '</small></div>' +
        (!isOwn ? '<button class="follow ' + (friendIds.has(post.user_id) ? 'is-friend' : '') + '" data-follow="' + post.user_id + '">' + (friendIds.has(post.user_id) ? "✦ Friends" : isFollowing ? "Following" : "Follow") + '</button>' : '<span class="muted">You</span>') + '</div>' +
        (post.caption && post.media_type !== "text" ? '<p style="margin:12px 0;white-space:pre-wrap">' + escape(post.caption) + '</p>' : '') +
        '<div class="social-media">' + content + '</div>' +
        '<div class="post-actions"><button class="' + (isLiked ? "liked" : "") + '" data-like="' + post.id + '" aria-label="Like post">♥ ' + short(likes) + '</button>' +
        '<button data-comment="' + post.id + '">☷ ' + short(comments) + '</button><button data-share="' + post.id + '">↗ Share</button><span>◉ ' + short(views) + ' views</span></div>' +
        '<div class="muted" style="margin-top:7px">' + short(post.followers_count || 0) + ' followers · ' + escape(post.media_type.toUpperCase()) + '</div></div></article>';
    }).join("");
    feed.innerHTML = cards;
    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.55) return;
          observer.unobserve(entry.target);
          const card = entry.target;
          const id = card.dataset.postId;
          const post = remotePosts.find(p => p.id === id);
          if (!post || post.user_id === signedInUser?.id) return;
          const key = "acoulys-viewed:" + signedInUser.id + ":" + id;
          try {
            if (sessionStorage.getItem(key)) return;
            sessionStorage.setItem(key, "1");
          } catch (_) {}
          client.rpc("record_post_view", { post_uuid: id }).then(async ({ error }) => {
            if (error) { console.warn("Could not record post view:", error.message); return; }
            const { data } = await client.from("posts").select("view_count").eq("id", id).maybeSingle();
            if (data) {
              post.view_count = Number(data.view_count || 0);
              const counter = card.querySelector(".post-actions span");
              if (counter) counter.textContent = "◉ " + short(post.view_count) + " views";
            }
          });
        });
      }, { threshold: [0.55] });
      feed.querySelectorAll(".social-post").forEach(card => observer.observe(card));
    }
  }
  async function renderOwnStats() {
    if (!signedInUser) return;
    let box = $("socialStats");
    if (!box) {
      box = document.createElement("div");
      box.id = "socialStats";
      box.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;margin:0 0 14px";
      $("feed")?.parentElement?.insertBefore(box, $("feed"));
    }
    const [postsRes, followersRes, followingRes] = await Promise.all([
      client.from("posts").select("id", { count: "exact", head: true }).eq("user_id", signedInUser.id),
      client.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", signedInUser.id),
      client.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", signedInUser.id)
    ]);
    if (postsRes.error || followersRes.error || followingRes.error) return;
    box.innerHTML = '<span class="pill">✦ ' + short(postsRes.count || 0) + ' posts</span><span class="pill">♧ ' + short(followersRes.count || 0) + ' followers</span><span class="pill">↗ ' + short(followingRes.count || 0) + ' following</span>';
  }
  // Larger uploads use Supabase Storage's resumable TUS endpoint. The supplied
  // TikTok example's two-stage pattern applies, but its upload URL and headers do not.
  let tusClientPromise = null;
  function loadTusClient() {
    if (window.tus?.Upload) return Promise.resolve(window.tus);
    if (tusClientPromise) return tusClientPromise;
    tusClientPromise = new Promise((resolve, reject) => {
      const sources = [
        "https://cdn.jsdelivr.net/npm/tus-js-client@4.3.1/dist/tus.min.js",
        "https://unpkg.com/tus-js-client@4.3.1/dist/tus.min.js"
      ];
      const attempt = index => {
        if (window.tus?.Upload) return resolve(window.tus);
        if (index >= sources.length) { tusClientPromise = null; return reject(new Error("Could not load the resumable upload library. Check your connection and try again.")); }
        const script = document.createElement("script");
        script.src = sources[index];
        script.async = true;
        script.onload = () => window.tus?.Upload ? resolve(window.tus) : attempt(index + 1);
        script.onerror = () => { script.remove(); attempt(index + 1); };
        document.head.appendChild(script);
      };
      attempt(0);
    });
    return tusClientPromise;
  }
  async function uploadMediaToCloud(path, blob, button) {
    // Small files use the simple Storage upload. Larger files upload in resumable chunks.
    const RESUMABLE_THRESHOLD = 50 * 1024 * 1024;
    if (blob.size <= RESUMABLE_THRESHOLD) {
      console.info("[Musicali upload] Using direct Storage upload:", Math.round(blob.size / 1024 / 1024 * 10) / 10, "MB");
      const { error } = await client.storage.from("musicali-media").upload(path, blob, {
        contentType: blob.type || "application/octet-stream",
        cacheControl: "3600",
        upsert: false
      });
      if (error) throw error;
      return;
    }
    console.info("[Musicali upload] File exceeds 50 MB; using resumable upload.");
    const tus = await loadTusClient();
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) throw new Error("Your sign-in session expired. Sign in again before uploading.");
    const parsedSupabaseUrl = new URL(client.supabaseUrl);
    if (parsedSupabaseUrl.protocol !== "https:" && parsedSupabaseUrl.hostname !== "localhost" && parsedSupabaseUrl.hostname !== "127.0.0.1") {
      throw new Error("Secure upload blocked: the Supabase endpoint must use HTTPS. Check the Supabase Project URL in auth.js.");
    }
    const baseUrl = parsedSupabaseUrl.origin;
    await new Promise((resolve, reject) => {
      let upload;
      try {
        upload = new tus.Upload(blob, {
          endpoint: baseUrl + "/storage/v1/upload/resumable",
          retryDelays: [0, 1000, 3000, 5000, 10000],
          chunkSize: 6 * 1024 * 1024,
          uploadDataDuringCreation: true,
          removeFingerprintOnSuccess: true,
          headers: {
            authorization: "Bearer " + accessToken,
            apikey: client.supabaseKey
          },
          metadata: {
            bucketName: "musicali-media",
            objectName: path,
            contentType: blob.type || "application/octet-stream",
            cacheControl: "3600"
          },
          onProgress(bytesUploaded, bytesTotal) {
            if (button && bytesTotal > 0) button.textContent = "Uploading " + Math.min(99, Math.round(bytesUploaded / bytesTotal * 100)) + "%…";
          },
          onError: reject,
          onSuccess: resolve
        });
        upload.start();
      } catch (error) {
        reject(error);
      }
    });
  }
  function mediaMimeFromName(name) {
    const ext = String(name || "").split(".").pop().toLowerCase();
    return ({ mp4:"video/mp4",m4v:"video/x-m4v",mov:"video/quicktime",webm:"video/webm",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",avif:"image/avif",mp3:"audio/mpeg",m4a:"audio/mp4",wav:"audio/wav",ogg:"audio/ogg" })[ext] || "";
  }
  function setBlogPublishStatus(message, isError = false) {
    const el = $("blogPublishStatus");
    if (el) {
      el.textContent = message || "";
      el.style.color = isError ? "var(--danger, #c45b75)" : "var(--muted)";
    }
  }
  async function publishToCloud({ blob = null, mediaType = "text", caption = "", fileName = "" }) {
    if (busy) {
      say("A post is already being published. Please wait a moment.");
      return false;
    }
    // Resolve the active session at click time rather than trusting an old
    // cached auth state from page startup.
    try {
      const { data: authData, error: authError } = await client.auth.getUser();
      if (authError) throw authError;
      signedInUser = authData?.user || null;
    } catch (authError) {
      signedInUser = null;
      console.warn("Acoulys could not verify the publishing session:", authError);
    }
    if (!signedInUser) {
      // Keep the selected Blob/caption in memory and resume after sign-in.
      pendingPublish = { blob, mediaType, caption, fileName };
      setBlogPublishStatus("Sign in first. Your post will be ready to publish after you sign in.", true);
      say("Sign in first. Acoulys will continue publishing your post after sign-in.");
      window.acoulysAuth?.open();
      return false;
    }
    if (mediaType !== "text" && !blob) { say("Create or import a photo, video, or audio file first."); return false; }
    if (mediaType === "text" && !String(caption || "").trim()) { setBlogPublishStatus("Write something before publishing.", true); return false; }
    if (mediaType === "text" && String(caption || "").trim().length > 12000) { setBlogPublishStatus("Your post is too long. Keep the title and text within 12,000 characters.", true); return false; }
    if (mediaType === "text") setBlogPublishStatus("Publishing your post…");
    if (blob && !blob.type) { const inferred = mediaMimeFromName(fileName); if (inferred) blob = new Blob([blob], { type: inferred }); }
    if (blob) { const inferred = blob.type || mediaMimeFromName(fileName); const actual = inferred.startsWith("image/") ? "image" : inferred.startsWith("video/") ? "video" : inferred.startsWith("audio/") ? "audio" : ""; if (actual) mediaType = actual; }
    busy = true;
    const button = mediaType === "text" ? $("blogPublish") : $("publishPost");
    if (button) { button.disabled = true; button.dataset.originalText ||= button.textContent; button.textContent = "Publishing…"; }
    const status = $("studioStatus");
    const oldStatus = status?.textContent || "";
    if (status && mediaType !== "text") status.textContent = "Preparing your post…";
    let path = null;
    let postCreated = false;
    try {
      // The posts.user_id foreign key requires a profile row. Ensure it exists
      // before spending time uploading a large file.
      try {
        await ensureProfile(signedInUser);
      } catch (profileError) {
        throw new Error("Your Acoulys profile could not be prepared: " + (profileError?.message || "profile setup failed"));
      }
      if (blob) {
        if (status && mediaType !== "text") status.textContent = "Uploading your media…";
        const ext = (fileName.split(".").pop() || ({ "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "video/mp4":"mp4", "audio/mpeg":"mp3" }[blob.type] || blob.type.split("/")[1] || "bin")).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
        path = signedInUser.id + "/" + Date.now() + "-" + Math.random().toString(36).slice(2, 9) + "." + ext;
        await uploadMediaToCloud(path, blob, button);
      }
      if (status && mediaType !== "text") status.textContent = "Saving your post…";
      const row = { user_id: signedInUser.id, caption: String(caption || "").trim(), media_path: path, media_type: mediaType, visibility: "public" };
      const { data, error } = await client.from("posts").insert(row).select("id").single();
      if (error) throw error;
      postCreated = true;
      if (mediaType === "text") {
        if (typeof window.closeBlogComposer === "function") window.closeBlogComposer();
        else $("blogModal") && ($("blogModal").style.display = "none");
      } else if (typeof window.closeStudio === "function") window.closeStudio();
      setBlogPublishStatus("Published successfully. Your post is now in the Acoulys community feed.");
      say("Published to Acoulys! Your post is now in the shared feed.");
      if (typeof window.readLibrary === "function" && typeof window.saveLibraryItem === "function") {
        // Keep a local archive copy only when it is already a local creation.
        if (blob && typeof window.localProfileName === "function") {
          try { await window.saveLibraryItem({ id: "archive_" + data.id, name: window.localProfileName(), author: window.localProfileName(), caption: String(caption || ""), type: blob.type, blob, createdAt: Date.now(), draft: false, published: false }); } catch (_) {}
        }
      }
      await loadSocialData();
      return true;
    } catch (error) {
      if (path && !postCreated) {
        try { await client.storage.from("musicali-media").remove([path]); } catch (_) {}
      }
      console.error("Acoulys publish failed:", error);
      if (postCreated) {
        if (mediaType === "text") setBlogPublishStatus("Published successfully. Refresh if it does not appear in your feed.");
        say("Your post was published, but the feed could not refresh. Refresh Acoulys to see it.");
        return true;
      }
      const responseBody = error?.originalResponse?.getBody?.() || error?.response?.data || error?.body || "";
      const statusCode = error?.originalResponse?.getStatus?.() || error?.status || error?.statusCode || error?.response?.status || "";
      const baseMessage = error?.message || "Publishing failed.";
      const detail = typeof responseBody === "string" ? responseBody : JSON.stringify(responseBody);
      const message = [statusCode ? "HTTP " + statusCode : "", baseMessage, detail && detail !== baseMessage ? detail : ""].filter(Boolean).join(" · ");
      if (mediaType === "text") setBlogPublishStatus("Could not publish: " + message, true);
      if (status && mediaType !== "text") status.textContent = "Publish failed: " + message;
      console.error("Acoulys backend setup hint:", message);
      if (/relation .* does not exist|column .* does not exist|schema cache|could not find the .* table/i.test(message)) {
        say("Acoulys database is not set up yet. Run the complete backend/setup.sql file in Supabase SQL Editor, then refresh.");
      } else if (/row-level security|permission denied|bucket/i.test(message)) {
        say("Supabase is blocking this upload. Run the complete backend/setup.sql file, confirm it succeeds, then try again.");
      } else {
        say("Could not publish: " + message);
      }
      return false;
    } finally {
      busy = false;
      if (button) { button.disabled = false; if (button.dataset.originalText) button.textContent = button.dataset.originalText; }
    }
  }
  async function publishLocalDraft(id) {
    if (!signedInUser) { say("Sign in to publish a draft."); window.acoulysAuth?.open(); return; }
    const items = await window.readLibrary();
    const item = items.find(entry => entry.id === id);
    if (!item) { say("That draft is no longer available on this device."); return; }
    const mediaType = item.kind === "blog" || item.type === "text/plain" ? "text" : item.type?.startsWith("image/") ? "image" : item.type?.startsWith("video/") ? "video" : item.type?.startsWith("audio/") ? "audio" : "";
    if (!mediaType) { say("This file type cannot be published yet."); return; }
    const caption = mediaType === "text" ? ((item.title ? item.title + "\n\n" : "") + (item.content || item.caption || "")) : (item.caption || "");
    const published = await publishToCloud({ blob: mediaType === "text" ? null : item.blob, mediaType, caption, fileName: item.name || "" });
    // Keep the local draft intact if publishing fails.
    if (published) {
      await window.deleteLibraryItem(id);
      if (typeof window.renderPage === "function") await window.renderPage("Drafts");
    }
  }
  async function toggleLike(postId) {
    const post = remotePosts.find(p => p.id === postId);
    if (!post || !signedInUser) { say("Sign in to like posts."); return; }
    const { data: existing, error: findError } = await client.from("likes").select("post_id").eq("user_id", signedInUser.id).eq("post_id", postId).maybeSingle();
    if (findError) { say("Could not check your like. " + findError.message); return; }
    if (existing) {
      const { error } = await client.from("likes").delete().eq("user_id", signedInUser.id).eq("post_id", postId);
      if (error) { say("Could not remove like. " + error.message); return; }
    } else {
      const { error } = await client.from("likes").insert({ user_id: signedInUser.id, post_id: postId });
      if (error) { say("Could not like this post. " + error.message); return; }
    }
    await loadSocialData();
  }
  async function toggleFollow(userId) {
    if (!signedInUser || userId === signedInUser.id) return;
    if (followedIds.has(userId)) {
      const { error } = await client.from("follows").delete().eq("follower_id", signedInUser.id).eq("following_id", userId);
      if (error) { say("Could not unfollow. " + error.message); return; }
      followedIds.delete(userId);
      say("Unfollowed creator.");
    } else {
      const { error } = await client.from("follows").insert({ follower_id: signedInUser.id, following_id: userId });
      if (error) { say("Could not follow. " + error.message); return; }
      followedIds.add(userId);
      say("You're following this creator ✦");
    }
    await loadSocialData();
  }
  const commentStyle = document.createElement("style");
  commentStyle.textContent = ".comment-overlay{position:fixed;inset:0;z-index:2147482000;background:#08070dcc;display:flex;align-items:flex-end;justify-content:center}.comment-panel{width:min(100%,680px);max-height:90dvh;background:var(--panel,#171421);color:var(--text,#fff);border:1px solid #ffffff22;border-radius:22px 22px 0 0;display:flex;flex-direction:column;overflow:hidden}.comment-head{display:flex;justify-content:space-between;padding:16px 18px;border-bottom:1px solid #ffffff18}.comment-list{overflow:auto;min-height:120px;padding:8px 18px 18px}.comment-row{display:flex;align-items:flex-start;gap:10px;padding:13px 0;border-bottom:1px solid #ffffff12}.comment-row .avatar{width:30px;height:30px;font-size:10px}.comment-content{min-width:0;flex:1}.comment-row.reply{margin-left:28px;padding-left:12px;border-left:2px solid var(--accent1,#a78bfa)}.comment-row strong{font-size:13px}.comment-row small{color:#aaa2b7;margin-left:8px}.comment-row p{margin:6px 0 7px;white-space:pre-wrap;overflow-wrap:anywhere}.comment-tools{display:flex;gap:14px}.comment-tools button,.reply-form button{background:none;color:#bda4ed;font-size:12px;padding:4px 0}.comment-tools button.active{color:#fb7185;font-weight:800}.reply-form{display:flex;gap:7px;margin-top:8px}.reply-form input{flex:1;min-width:0;background:#ffffff0b;border:1px solid #ffffff22;border-radius:15px;color:inherit;padding:8px 11px}.comment-empty{padding:36px 12px;text-align:center;color:#aaa2b7}.comment-compose{display:flex;gap:9px;padding:12px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #ffffff18}.comment-compose input{flex:1;min-width:0;border:1px solid #ffffff28;border-radius:22px;padding:12px 15px;background:#ffffff0b;color:inherit}.comment-compose button{border:0;border-radius:22px;padding:0 18px;background:var(--accent,#b78cff);color:#171421;font-weight:800}.comment-close{background:transparent;color:inherit;font-size:22px}";
  document.head.appendChild(commentStyle);
  async function openComments(postId) {
    if (!signedInUser) { say("Sign in to view and add comments."); return; }
    document.querySelector(".comment-overlay")?.remove();
    const overlay = document.createElement("div");
    overlay.className = "comment-overlay";
    overlay.innerHTML = '<section class="comment-panel" role="dialog" aria-modal="true" aria-label="Comments"><header class="comment-head"><strong>Comments</strong><button class="comment-close" type="button" aria-label="Close comments">×</button></header><div class="comment-list"><div class="comment-empty">Loading comments…</div></div><form class="comment-compose"><input name="body" maxlength="1200" placeholder="Add a comment…" autocomplete="off" required><button type="submit">Post</button></form></section>';
    document.body.appendChild(overlay);
    const list = overlay.querySelector(".comment-list");
    const close = () => overlay.remove();
    overlay.querySelector(".comment-close").addEventListener("click", close);
    overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
    const loadComments = async () => {
      list.innerHTML = '<div class="comment-empty">Loading comments…</div>';
      const {data,error} = await client.from("comments").select("id,user_id,body,created_at,parent_comment_id").eq("post_id",postId).order("created_at",{ascending:true}).limit(300);
      if(error){list.innerHTML='<div class="comment-empty">Comments could not load: '+escape(error.message)+'</div>';return;}
      const rows=data||[];
      if(!rows.length){list.innerHTML='<div class="comment-empty">No comments yet. Start the conversation.</div>';return;}
      const userIds=[...new Set(rows.map(r=>r.user_id))], ids=rows.map(r=>r.id);
      const [pr,rr]=await Promise.all([
        client.from("profiles").select("id,username,display_name,avatar_path").in("id",userIds),
        client.from("comment_reactions").select("comment_id,user_id,reaction").in("comment_id",ids)
      ]);
      if(pr.error) console.warn("Comment profile lookup failed:",pr.error.message);
      if(rr.error) console.warn("Comment reaction lookup failed:",rr.error.message);
      const profilesWithAvatars=await withAvatars(pr.data||[]);
      const profiles=new Map(profilesWithAvatars.map(p=>[p.id,p])), reactions=rr.data||[];
      const rowHtml=row=>{
        const p=profiles.get(row.user_id), name=p?.display_name||p?.username||"Acoulys creator", handle=p?.username?"@"+p.username:"";
        const mine=reactions.find(r=>r.comment_id===row.id&&r.user_id===signedInUser.id)?.reaction||"";
        const likes=reactions.filter(r=>r.comment_id===row.id&&r.reaction==="like").length;
        const dislikes=reactions.filter(r=>r.comment_id===row.id&&r.reaction==="dislike").length;
        return '<article class="comment-row '+(row.parent_comment_id?'reply':'')+'">'+avatarMarkup(p,name)+'<div class="comment-content"><strong>'+escape(name)+'</strong><small>'+escape(handle)+' · '+dateLabel(row.created_at)+'</small><p>'+escape(row.body)+'</p><div class="comment-tools"><button type="button" class="'+(mine==="like"?"active":"")+'" data-comment-reaction="'+row.id+'" data-reaction="like">♥ '+likes+'</button><button type="button" class="'+(mine==="dislike"?"active":"")+'" data-comment-reaction="'+row.id+'" data-reaction="dislike">👎 '+dislikes+'</button><button type="button" data-reply="'+row.id+'">↳ Reply</button></div><form class="reply-form" data-reply-form="'+row.id+'" hidden><input name="body" maxlength="1200" placeholder="Write a reply…" required><button type="submit">Send</button></form></div></article>';
      };
      const roots=rows.filter(r=>!r.parent_comment_id), children=new Map();
      rows.filter(r=>r.parent_comment_id).forEach(r=>{const arr=children.get(r.parent_comment_id)||[];arr.push(r);children.set(r.parent_comment_id,arr);});
      list.innerHTML=roots.map(r=>rowHtml(r)+(children.get(r.id)||[]).map(rowHtml).join("")).join("");
      const rootIds=new Set(roots.map(r=>r.id)), orphans=rows.filter(r=>r.parent_comment_id&&!rootIds.has(r.parent_comment_id));
      if(orphans.length) list.insertAdjacentHTML("beforeend",orphans.map(rowHtml).join(""));
    };
    const submitComment=async(body,parentId=null)=>{
      const clean=String(body||"").trim();
      if(!clean||clean.length>1200){say("Comments must contain 1 to 1,200 characters.");return false;}
      const row={post_id:postId,user_id:signedInUser.id,body:clean};
      if(parentId) row.parent_comment_id=parentId;
      const {error}=await client.from("comments").insert(row);
      if(error){say("Could not add comment. "+error.message);return false;}
      await loadComments(); await loadSocialData(); return true;
    };
    list.addEventListener("click",async event=>{
      const reply=event.target.closest("[data-reply]"), reaction=event.target.closest("[data-comment-reaction]");
      if(reply){const form=list.querySelector('[data-reply-form="'+reply.dataset.reply+'"]');if(form){form.hidden=!form.hidden;if(!form.hidden)form.querySelector("input")?.focus();}}
      if(reaction){
        const id=reaction.dataset.commentReaction, kind=reaction.dataset.reaction;
        const {data:existing,error}=await client.from("comment_reactions").select("reaction").eq("comment_id",id).eq("user_id",signedInUser.id).maybeSingle();
        if(error){say("Could not update reaction. "+error.message);return;}
        const result=existing?.reaction===kind
          ? await client.from("comment_reactions").delete().eq("comment_id",id).eq("user_id",signedInUser.id)
          : await client.from("comment_reactions").upsert({comment_id:id,user_id:signedInUser.id,reaction:kind},{onConflict:"user_id,comment_id"});
        if(result.error){say("Could not update reaction. "+result.error.message);return;}
        await loadComments();
      }
    });
    list.addEventListener("submit",async event=>{
      const form=event.target.closest("[data-reply-form]");if(!form)return;
      event.preventDefault();const input=form.querySelector("input"),button=form.querySelector("button");button.disabled=true;
      const ok=await submitComment(input.value,form.dataset.replyForm);button.disabled=false;if(ok)say("Reply posted.");
    });
    overlay.querySelector(".comment-compose").addEventListener("submit",async event=>{
      event.preventDefault();const input=overlay.querySelector('input[name="body"]'),button=overlay.querySelector("button[type=submit]");
      button.disabled=true;const ok=await submitComment(input.value);button.disabled=false;if(ok)input.value="";
    });
    await loadComments();
  }
  async function sharePost(postId) {
    const url = location.origin + location.pathname + "?post=" + encodeURIComponent(postId);
    try {
      if (navigator.share) await navigator.share({ title: "Acoulys post", text: "Look at this post on Acoulys", url });
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); say("Post link copied."); }
      else say("Copy this post link: " + url);
      await client.from("notifications").select("id").limit(1); // no notification is fabricated for a share
    } catch (error) {
      if (error?.name !== "AbortError") say("Couldn't share this post from this browser.");
    }
  }
  document.addEventListener("click", event => {
    const filter = event.target.closest("[data-filter]");
    if (filter) {
      event.preventDefault(); event.stopImmediatePropagation();
      document.querySelectorAll("[data-filter]").forEach(button => button.classList.toggle("active", button === filter));
      renderSocialFeed();
      return;
    }
    const like = event.target.closest("[data-like]");
    const follow = event.target.closest("[data-follow]");
    const comment = event.target.closest("[data-comment]");
    const share = event.target.closest("[data-share]");
    const draft = event.target.closest("[data-publish-draft]");
    if (like) { event.preventDefault(); event.stopImmediatePropagation(); toggleLike(like.dataset.like); return; }
    if (follow) { event.preventDefault(); event.stopImmediatePropagation(); toggleFollow(follow.dataset.follow); return; }
    if (comment) { event.preventDefault(); event.stopImmediatePropagation(); openComments(comment.dataset.comment); return; }
    if (share) { event.preventDefault(); event.stopImmediatePropagation(); sharePost(share.dataset.share); return; }
    if (draft) { event.preventDefault(); event.stopImmediatePropagation(); publishLocalDraft(draft.dataset.publishDraft); return; }
    if (event.target.closest("#publishPost")) {
      event.preventDefault(); event.stopImmediatePropagation();
      const creation = window.acoulysGetCurrentCreation?.() || {};
      const blob = creation.blob;
      if (!blob) { say("Choose or record a photo, video, or audio clip first."); return; }
      const mediaType = blob.type?.startsWith("image/") ? "image" : blob.type?.startsWith("audio/") ? "audio" : blob.type?.startsWith("video/") ? "video" : "";
      if (!mediaType) { say("This file type cannot be published yet."); return; }
      publishToCloud({ blob, mediaType, caption: creation.caption || $("postCaption")?.value || "", fileName: creation.fileName || $("mediaImport")?.files?.[0]?.name || "" });
      return;
    }
    if (event.target.closest("#blogPublish")) {
      event.preventDefault(); event.stopImmediatePropagation();
      const title = $("blogTitleInput")?.value.trim() || "";
      const content = $("blogBodyInput")?.value.trim() || "";
      if (!content) { say("Write something first, even if it is one sentence."); return; }
      publishToCloud({ mediaType: "text", caption: (title ? title + "\n\n" : "") + content });
    }
  }, true);
  // A signed-in session can publish, and the feed refreshes after auth changes.
  client.auth.onAuthStateChange((_event, session) => {
    signedInUser = session?.user || null;
    if (signedInUser) {
      window.setTimeout(() => {
        const queued = pendingPublish;
        pendingPublish = null;
        loadSocialData().catch(error => {
          console.error("Acoulys feed load failed:", error);
          say("Couldn't refresh the feed: " + (error?.message || "unknown error"));
        });
        if (queued) publishToCloud(queued).catch(error => {
          console.error("Queued Acoulys publish failed:", error);
          say("Could not finish publishing: " + (error?.message || "unknown error"));
        });
      }, 0);
    } else renderSignedOut();
  });

  // Direct messages are persisted in Supabase and visible only to their two participants.
  async function getDiscoverData() {
    const {data:auth,error:authError}=await client.auth.getUser();
    if(authError)return {ok:false,message:authError.message};
    if(!auth?.user)return {ok:false,requiresSignIn:true,message:"Sign in to discover real Musicali creators and community posts."};
    const [profilesResult,postsResult]=await Promise.all([
      client.from("profiles").select("id,username,display_name,bio,avatar_path,created_at").order("created_at",{ascending:false}).limit(48),
      client.from("posts").select("id,user_id,caption,media_path,media_type,visibility,view_count,created_at").eq("visibility","public").order("created_at",{ascending:false}).limit(48)
    ]);
    if(profilesResult.error)return {ok:false,message:profilesResult.error.message};
    if(postsResult.error)return {ok:false,message:postsResult.error.message};
    const posts=postsResult.data||[];
    const ids=[...new Set(posts.map(p=>p.user_id).filter(Boolean))];
    const postProfiles=ids.length?await client.from("profiles").select("id,username,display_name,avatar_path").in("id",ids):{data:[],error:null};
    if(postProfiles.error)return {ok:false,message:postProfiles.error.message};
    const byId=new Map([...(profilesResult.data||[]),...(postProfiles.data||[])].map(p=>[p.id,p]));
    const counts={};posts.forEach(p=>counts[p.user_id]=(counts[p.user_id]||0)+1);
    const creators=await withAvatars((profilesResult.data||[]).map(p=>({...p,public_post_count:counts[p.id]||0})));
    const enriched=await Promise.all(posts.map(async p=>{
      const rawProfile=byId.get(p.user_id)||null;
      const profile=rawProfile?await withAvatar(rawProfile):null;
      let mediaUrl="";
      if(p.media_path&&p.media_type!=="text"){
        const {data}=await client.storage.from("musicali-media").createSignedUrl(p.media_path,3600);
        mediaUrl=data?.signedUrl||"";
      }
      return {...p,profile,media_url:mediaUrl};
    }));
    return {ok:true,creators,posts:enriched};
  }
  async function areFriends(peerId) {
    if(!signedInUser||!peerId||peerId===signedInUser.id)return false;
    const [outgoing,incoming]=await Promise.all([
      client.from("follows").select("follower_id").eq("follower_id",signedInUser.id).eq("following_id",peerId).maybeSingle(),
      client.from("follows").select("follower_id").eq("follower_id",peerId).eq("following_id",signedInUser.id).maybeSingle()
    ]);
    return !outgoing.error&&!incoming.error&&!!outgoing.data&&!!incoming.data;
  }
  async function listFriends() {
    if(!signedInUser)return {ok:false,message:"Sign in to view your friends."};
    const {data:outgoing,error}=await client.from("follows").select("following_id").eq("follower_id",signedInUser.id);
    if(error)return {ok:false,message:error.message};
    const ids=(outgoing||[]).map(x=>x.following_id);
    if(!ids.length)return {ok:true,friends:[]};
    const {data:incoming,error:incomingError}=await client.from("follows").select("follower_id").eq("following_id",signedInUser.id).in("follower_id",ids);
    if(incomingError)return {ok:false,message:incomingError.message};
    const friendIds=(incoming||[]).map(x=>x.follower_id);
    if(!friendIds.length)return {ok:true,friends:[]};
    const {data:profiles,error:profileError}=await client.from("profiles").select("id,username,display_name,avatar_path").in("id",friendIds).order("username");
    if(profileError)return {ok:false,message:profileError.message};
    return {ok:true,friends:await withAvatars(profiles||[])};
  }
  async function findMember(username) {
    if(!signedInUser)return {ok:false,message:"Sign in to find members."};
    const clean=String(username||"").trim().replace(/^@/,"").toLowerCase();
    if(!/^[a-z0-9_]{3,24}$/.test(clean))return {ok:false,message:"Enter a valid @username."};
    const {data,error}=await client.from("profiles").select("id,username,display_name,avatar_path").eq("username",clean).maybeSingle();
    if(error)return {ok:false,message:error.message};
    if(!data)return {ok:false,message:"No member found with that username."};
    if(data.id===signedInUser.id)return {ok:false,message:"That's your own account."};
    if(!(await areFriends(data.id)))return {ok:false,message:"You can DM friends only. Follow each other first to become friends."};
    return {ok:true,profile:await withAvatar(data)};
  }
  async function listDirectConversations() {
    if (!signedInUser) return {ok:false,message:"Sign in to open your inbox."};
    const friendsResult=await listFriends();
    if(!friendsResult.ok)return friendsResult;
    const friends=friendsResult.friends||[];
    if(!friends.length)return {ok:true,conversations:[]};
    const uid=signedInUser.id, ids=friends.map(p=>p.id);
    const {data,error}=await client.from("messages")
      .select("id,sender_id,recipient_id,body,created_at,read_at,media_path,media_type,media_name,media_duration_seconds")
      .or("sender_id.eq."+uid+",recipient_id.eq."+uid)
      .order("created_at",{ascending:false}).limit(1000);
    if(error)return {ok:false,message:error.message};
    const latest=new Map(), unread=new Map();
    for(const row of data||[]){
      const peer=row.sender_id===uid?row.recipient_id:row.sender_id;
      if(!ids.includes(peer))continue;
      if(!latest.has(peer))latest.set(peer,row);
      if(row.recipient_id===uid&&!row.read_at)unread.set(peer,(unread.get(peer)||0)+1);
    }
    return {ok:true,conversations:friends.map(profile=>({...latest.get(profile.id),peer_id:profile.id,unread:unread.get(profile.id)||0,profile,has_history:latest.has(profile.id)})).sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0))};
  }
  async function listDirectMessages(peerId) {
    if(!signedInUser)return {ok:false,message:"Sign in to read messages."};
    if(!peerId||peerId===signedInUser.id)return {ok:false,message:"Choose another member."};
    const uid=signedInUser.id;
    const [sent,received]=await Promise.all([
      client.from("messages").select("id,sender_id,recipient_id,body,created_at,read_at,media_path,media_type,media_name,media_size,media_duration_seconds").eq("sender_id",uid).eq("recipient_id",peerId).order("created_at",{ascending:true}).limit(300),
      client.from("messages").select("id,sender_id,recipient_id,body,created_at,read_at,media_path,media_type,media_name,media_size,media_duration_seconds").eq("sender_id",peerId).eq("recipient_id",uid).order("created_at",{ascending:true}).limit(300)
    ]);
    if(sent.error)return {ok:false,message:sent.error.message};
    if(received.error)return {ok:false,message:received.error.message};
    const rows=[...(sent.data||[]),...(received.data||[])].sort((a,b)=>new Date(a.created_at)-new Date(b.created_at));
    const senderIds=[...new Set(rows.map(m=>m.sender_id))];
    const {data:profiles}=senderIds.length?await client.from("profiles").select("id,username,display_name,avatar_path").in("id",senderIds):{data:[]};
    const enrichedProfiles=await withAvatars(profiles||[]);
    const byId=new Map(enrichedProfiles.map(p=>[p.id,p]));
    return {ok:true,messages:rows.map(m=>({...m,sender_profile:byId.get(m.sender_id)||null}))};
  }
  async function sendDirectMessage(peerId,body) {
    if(!signedInUser)return {ok:false,message:"Sign in to send messages."};
    const clean=String(body||"").trim();
    if(!peerId||peerId===signedInUser.id)return {ok:false,message:"Choose another member."};
    if(!clean||clean.length>4000)return {ok:false,message:"Messages must contain 1 to 4,000 characters."};
    if(!(await areFriends(peerId)))return {ok:false,message:"Direct messages are for friends. Follow each other first."};
    const {data:recipient,error:recipientError}=await client.from("profiles").select("id").eq("id",peerId).maybeSingle();
    if(recipientError)return {ok:false,message:recipientError.message};
    if(!recipient)return {ok:false,message:"That member could not be found."};
    const {data,error}=await client.from("messages").insert({sender_id:signedInUser.id,recipient_id:peerId,body:clean}).select("id,created_at").single();
    return error?{ok:false,message:error.message}:{ok:true,message:data};
  }
  async function sendDirectMedia(peerId, file, mediaType, durationSeconds=0, button=null) {
    if(!signedInUser)return {ok:false,message:"Sign in to send media."};
    if(!peerId||peerId===signedInUser.id||!(await areFriends(peerId)))return {ok:false,message:"Media messages are for friends only."};
    if(!file||!["image","video","audio"].includes(mediaType))return {ok:false,message:"Choose a photo, video or voice note."};
    if(file.size>250*1024*1024)return {ok:false,message:"This file is over Acoulys' current 250 MB upload limit. Compress it or choose a smaller file."};
    if(mediaType==="video"&&durationSeconds>18000)return {ok:false,message:"Videos can be up to 5 hours long."};
    if(mediaType==="audio"&&durationSeconds>300)return {ok:false,message:"Voice notes can be up to 5 minutes long."};
    const ext=(file.name||"").split(".").pop().toLowerCase().replace(/[^a-z0-9]/g,"")||({image:"jpg",video:"mp4",audio:"webm"}[mediaType]);
    const path=signedInUser.id+"/dm/"+peerId+"/"+crypto.randomUUID()+"."+ext;
    try {
      await uploadMediaToCloud(path,file,button);
      const {data,error}=await client.from("messages").insert({
        sender_id:signedInUser.id,recipient_id:peerId,body:"",media_path:path,media_type:mediaType,
        media_name:(file.name||"").slice(0,180)||null,media_size:file.size,media_duration_seconds:Math.round(durationSeconds)||null
      }).select("id,created_at").single();
      if(error){await client.storage.from("musicali-media").remove([path]);throw error;}
      return {ok:true,message:data};
    } catch(error){return {ok:false,message:error.message||"Media could not be sent."};}
  }
  async function getDirectMediaUrl(path) {
    if(!path)return "";
    const {data,error}=await client.storage.from("musicali-media").createSignedUrl(path,3600);
    if(error){console.warn("Could not open private DM media:",error.message);return "";}
    return data?.signedUrl||"";
  }
  async function markDirectMessagesRead(peerId) {
    if(!signedInUser)return {ok:false,message:"Sign in first."};
    const {error}=await client.from("messages").update({read_at:new Date().toISOString()})
      .eq("sender_id",peerId).eq("recipient_id",signedInUser.id).is("read_at",null);
    return error?{ok:false,message:error.message}:{ok:true};
  }
  async function listNotifications() {
    if(!signedInUser)return {ok:false,message:"Sign in to view notifications."};
    const {data,error}=await client.from("notifications")
      .select("id,actor_id,kind,post_id,message,created_at,read_at")
      .eq("recipient_id",signedInUser.id).order("created_at",{ascending:false}).limit(80);
    if(error)return {ok:false,message:error.message};
    const ids=[...new Set((data||[]).map(n=>n.actor_id).filter(Boolean))];
    const {data:profiles,error:profileError}=ids.length
      ?await client.from("profiles").select("id,username,display_name").in("id",ids)
      :{data:[],error:null};
    if(profileError)return {ok:false,message:profileError.message};
    const map=new Map((profiles||[]).map(p=>[p.id,p]));
    return {ok:true,notifications:(data||[]).map(n=>({...n,actor:map.get(n.actor_id)||null}))};
  }
  async function markNotificationsRead(ids=[]) {
    if(!signedInUser)return {ok:false,message:"Sign in first."};
    let query=client.from("notifications").update({read_at:new Date().toISOString()})
      .eq("recipient_id",signedInUser.id).is("read_at",null);
    if(ids.length)query=query.in("id",ids);
    const {error}=await query;
    return error?{ok:false,message:error.message}:{ok:true};
  }
  let realtimeChannel=null;
  function connectSocialRealtime(userId) {
    if(realtimeChannel&&realtimeChannel.state!=="closed")return;
    realtimeChannel=client.channel("musicali-social-"+userId)
      .on("postgres_changes",{event:"*",schema:"public",table:"posts"},()=>loadSocialData().catch(e=>console.warn("Realtime feed refresh failed:",e)))
      .on("postgres_changes",{event:"*",schema:"public",table:"notifications",filter:"recipient_id=eq."+userId},()=>window.dispatchEvent(new CustomEvent("musicali:notifications-updated")))
      .on("postgres_changes",{event:"*",schema:"public",table:"messages",filter:"recipient_id=eq."+userId},()=>window.dispatchEvent(new CustomEvent("musicali:inbox-updated")))
      .on("postgres_changes",{event:"*",schema:"public",table:"messages",filter:"sender_id=eq."+userId},()=>window.dispatchEvent(new CustomEvent("musicali:inbox-updated")))
      .on("postgres_changes",{event:"*",schema:"public",table:"group_chat_messages"},()=>window.dispatchEvent(new CustomEvent("musicali:groups-updated")))
      .on("postgres_changes",{event:"*",schema:"public",table:"community_messages"},()=>window.dispatchEvent(new CustomEvent("musicali:communities-updated")))
      .subscribe();
  }

  async function listGroups() {
    if (!signedInUser) return {ok:false,message:"Sign in to use group chats."};
    const {data: memberships,error} = await client.from("group_chat_members").select("group_id").eq("user_id",signedInUser.id);
    if(error) return {ok:false,message:error.message};
    const ids=(memberships||[]).map(x=>x.group_id);
    if(!ids.length) return {ok:true,groups:[]};
    const {data:groups,error:groupError}=await client.from("group_chats").select("id,name,created_at").in("id",ids).order("created_at",{ascending:false});
    if(groupError) return {ok:false,message:groupError.message};
    const {data:members}=await client.from("group_chat_members").select("group_id").in("group_id",ids);
    return {ok:true,groups:(groups||[]).map(g=>({...g,member_count:(members||[]).filter(m=>m.group_id===g.id).length}))};
  }
  async function createGroup(name, memberNames) {
    if(!signedInUser)return {ok:false,message:"Sign in first to create a group."};
    const cleanName=String(name||"").trim();
    if(!cleanName||cleanName.length>70)return {ok:false,message:"Give your group a name (1 to 70 characters)."};
    const names=[...new Set(String(memberNames||"").split(",").map(n=>n.trim().replace(/^@/,"").toLowerCase()).filter(Boolean))];
    if(names.length<2)return {ok:false,message:"A group chat needs at least 3 people total: you and at least 2 friends."};
    if(names.length>29)return {ok:false,message:"A group chat can have at most 30 people, including you."};
    const {data:profiles,error}=await client.from("profiles").select("id,username").in("username",names);
    if(error)return {ok:false,message:error.message};
    const found=new Map((profiles||[]).map(p=>[p.username.toLowerCase(),p]));
    const missing=names.filter(n=>!found.has(n));
    if(missing.length)return {ok:false,message:"Username(s) not found: "+missing.join(", ")};
    const memberIds=[...new Set([...found.values()].map(p=>p.id).filter(id=>id!==signedInUser.id))];
    if(memberIds.length<2)return {ok:false,message:"Choose at least 2 other friends."};
    if(memberIds.length>29)return {ok:false,message:"A group chat can have at most 30 people total."};
    const {data:groupId,error:groupError}=await client.rpc("create_group_chat",{p_name:cleanName,p_member_ids:memberIds});
    if(groupError)return {ok:false,message:groupError.message};
    return {ok:true,message:"Group created with "+(memberIds.length+1)+" people!",groupId};
  }
  async function listGroupMessages(groupId) {
    if(!signedInUser)return {ok:false,message:"Sign in to read group messages."};
    const {data,error}=await client.from("group_chat_messages").select("id,body,created_at,sender_id").eq("group_id",groupId).order("created_at",{ascending:true}).limit(200);
    if(error)return {ok:false,message:error.message};
    const ids=[...new Set((data||[]).map(m=>m.sender_id))];
    const {data:profiles}=ids.length?await client.from("profiles").select("id,username,display_name,avatar_path").in("id",ids):{data:[]};
    const enrichedProfiles=await withAvatars(profiles||[]);
    const byId=new Map(enrichedProfiles.map(p=>[p.id,p]));
    return {ok:true,messages:(data||[]).map(m=>({...m,sender_name:byId.get(m.sender_id)?.display_name||byId.get(m.sender_id)?.username||"Member",sender_username:byId.get(m.sender_id)?.username||"",sender_profile:byId.get(m.sender_id)||null}))};
  }
  async function sendGroupMessage(groupId, body) {
    if(!signedInUser)return {ok:false,message:"Sign in to send messages."};
    const clean=String(body||"").trim();
    if(!clean||clean.length>4000)return {ok:false,message:"Messages must contain 1 to 4,000 characters."};
    const {error}=await client.from("group_chat_messages").insert({group_id:groupId,sender_id:signedInUser.id,body:clean});
    return error?{ok:false,message:error.message}:{ok:true};
  }

  // Keep every route back to For You on the shared feed, not the old device-only feed.
  async function listCommunities() {
    if(!signedInUser)return {ok:false,message:"Sign in to explore communities."};
    const {data,error}=await client.from("communities").select("id,name,slug,description,is_public,owner_id,created_at").order("created_at",{ascending:false}).limit(100);
    if(error)return {ok:false,message:error.message};
    const {data:memberships,error:memberError}=await client.from("community_members").select("community_id").eq("user_id",signedInUser.id);
    if(memberError)return {ok:false,message:memberError.message};
    const joined=new Set((memberships||[]).map(m=>m.community_id));
    return {ok:true,communities:(data||[]).map(c=>({...c,is_member:joined.has(c.id)}))};
  }
  async function createCommunity(name,slug,description,isPublic=true) {
    if(!signedInUser)return {ok:false,message:"Sign in to create a community."};
    const cleanSlug=String(slug||"").trim().toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"");
    const {data,error}=await client.rpc("create_community",{p_name:String(name||"").trim(),p_slug:cleanSlug,p_description:String(description||"").trim(),p_is_public:!!isPublic});
    return error?{ok:false,message:error.message}:{ok:true,communityId:data,message:"Community created with #general and #announcements."};
  }
  async function joinCommunity(communityId) {
    if(!signedInUser)return {ok:false,message:"Sign in to join a community."};
    const {error}=await client.rpc("join_community",{p_community:communityId});
    return error?{ok:false,message:error.message}:{ok:true};
  }
  async function listCommunityChannels(communityId) {
    if(!signedInUser)return {ok:false,message:"Sign in first."};
    const {data,error}=await client.from("community_channels").select("id,name,description,channel_type,position").eq("community_id",communityId).order("position").order("name");
    return error?{ok:false,message:error.message}:{ok:true,channels:data||[]};
  }
  async function createCommunityChannel(communityId,name,description="",channelType="text") {
    if(!signedInUser)return {ok:false,message:"Sign in first."};
    const clean=String(name||"").trim().toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"");
    if(!clean)return {ok:false,message:"Enter a channel name."};
    const {error}=await client.from("community_channels").insert({community_id:communityId,name:clean,description:String(description||"").trim(),channel_type:channelType,created_by:signedInUser.id});
    return error?{ok:false,message:error.message}:{ok:true};
  }
  async function listCommunityMessages(channelId) {
    if(!signedInUser)return {ok:false,message:"Sign in first."};
    const {data,error}=await client.from("community_messages").select("id,channel_id,sender_id,body,created_at,edited_at").eq("channel_id",channelId).order("created_at",{ascending:true}).limit(250);
    if(error)return {ok:false,message:error.message};
    const ids=[...new Set((data||[]).map(m=>m.sender_id))];
    const {data:profiles,error:profileError}=ids.length?await client.from("profiles").select("id,username,display_name,avatar_path").in("id",ids):{data:[],error:null};
    if(profileError)return {ok:false,message:profileError.message};
    const enrichedProfiles=await withAvatars(profiles||[]);
    const byId=new Map(enrichedProfiles.map(p=>[p.id,p]));
    return {ok:true,messages:(data||[]).map(m=>({...m,sender_name:byId.get(m.sender_id)?.display_name||byId.get(m.sender_id)?.username||"Member",sender_username:byId.get(m.sender_id)?.username||"",sender_profile:byId.get(m.sender_id)||null}))};
  }
  async function sendCommunityMessage(channelId,body) {
    if(!signedInUser)return {ok:false,message:"Sign in first."};
    const clean=String(body||"").trim();
    if(!clean||clean.length>4000)return {ok:false,message:"Messages must contain 1 to 4,000 characters."};
    const {error}=await client.from("community_messages").insert({channel_id:channelId,sender_id:signedInUser.id,body:clean});
    return error?{ok:false,message:error.message}:{ok:true};
  }

  window.renderFeed = renderSocialFeed;
  async function listBlogs() {
    const { data, error } = await client.from("posts")
      .select("id,user_id,caption,created_at,profiles(username,display_name,avatar_path)")
      .eq("media_type", "text").eq("visibility", "public")
      .order("created_at", { ascending: false }).limit(100);
    if (error) return { ok: false, message: error.message, blogs: [] };
    const blogs = await Promise.all((data || []).map(async post => {
      const raw = Array.isArray(post.profiles) ? post.profiles[0] : post.profiles;
      const profile = await withAvatar(raw);
      return { ...post, profile, author: profile?.display_name || profile?.username || "Acoulys creator" };
    }));
    return { ok: true, blogs };
  }


  window.acoulysSocial = { refresh: () => loadSocialData(), publish: publishToCloud, listBlogs, listGroups, createGroup, listGroupMessages, sendGroupMessage, getDiscoverData, findMember, listFriends, listDirectConversations, listDirectMessages, sendDirectMessage, sendDirectMedia, getDirectMediaUrl, markDirectMessagesRead, listNotifications, markNotificationsRead, listCommunities, createCommunity, joinCommunity, listCommunityChannels, createCommunityChannel, listCommunityMessages, sendCommunityMessage };
  loadSocialData().catch(error => {
    console.error("Acoulys social startup failed:", error);
    const feed = $("feed");
    if (feed) feed.innerHTML = '<div class="empty"><h3>Community feed could not load</h3><p>' + escape(error?.message || "Check the Supabase connection and run backend/social-migration.sql.") + '</p><button class="gradient-btn" id="socialRetry">Try again</button></div>';
    $("socialRetry")?.addEventListener("click", () => loadSocialData().catch(err => say(err.message)));
  });
})();