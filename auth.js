/* Acoulys account access and profile onboarding. Never request a user's Google password. */
(() => {
  const SUPABASE_URL = "https://iiwcpshtdjanyiixosle.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_FFYD6lQmu6LfrPyhiVM9wg_e0hi41NC";
  const client = window.supabase?.createClient
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
  if (client) window.acoulysSupabase = client;

  const style = document.createElement("style");
  style.textContent = '#acoulysAuthGate{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;overflow:auto;padding:18px;background:radial-gradient(ellipse at 50% 0%,#2c1c39 0,transparent 48%),#100d18;color:#f8f5ff;font-family:Inter,system-ui,sans-serif}#acoulysAuthGate *{box-sizing:border-box}#acoulysAuthGate .gate-card{width:min(100%,500px);max-height:calc(100dvh - 36px);overflow:auto;padding:clamp(22px,4vw,36px);border:1px solid #ffffff1b;border-radius:26px;background:#191622f5;box-shadow:0 28px 100px #0008;text-align:center}#acoulysAuthGate .gate-mark{font-size:28px;font-weight:950;letter-spacing:4px;background:linear-gradient(110deg,#ff4d6d,#7657ff,#27d6c4);color:transparent;background-clip:text;-webkit-background-clip:text}#acoulysAuthGate .gate-spark{margin:13px auto;width:48px;height:4px;border-radius:9px;background:linear-gradient(90deg,#a78bfa,#f0abfc,#8be9fd)}#acoulysAuthGate h1{font-size:clamp(24px,5vw,30px);line-height:1.15;letter-spacing:-.7px;margin:0 0 9px}#acoulysAuthGate .gate-sub{color:#bdb5ce;font-size:13px;line-height:1.55;margin:0 auto 22px;max-width:360px}#acoulysAuthGate label{display:block;text-align:left;color:#e8e0f5;font-size:12px;font-weight:750;margin:0 0 7px}#acoulysAuthGate input,#acoulysAuthGate select{width:100%;min-width:0;height:45px;padding:0 12px;border-radius:12px;border:1px solid #4a405c;background:#100d18;color:#fff;outline:none;font-size:14px}#acoulysAuthGate input:focus,#acoulysAuthGate select:focus{border-color:#c4a7ff;box-shadow:0 0 0 3px #27d6c424}#acoulysAuthGate input[type=file]{height:auto;padding:10px;font-size:12px}#acoulysAuthGate #gateCode{letter-spacing:8px;text-align:center;font-size:22px;font-weight:800}#acoulysAuthGate .gate-primary{width:100%;min-height:48px;margin-top:14px;border:0;border-radius:13px;background:linear-gradient(110deg,#ff647c,#27d6c4);color:#1a1324;font-weight:850;font-size:14px;cursor:pointer}#acoulysAuthGate .gate-primary:disabled{opacity:.6;cursor:wait}#acoulysAuthGate .gate-status{min-height:22px;margin:12px 0 0;color:#d2fff9;font-size:12px;line-height:1.5}#acoulysAuthGate .gate-secondary{margin-top:8px;padding:8px;background:none;border:0;color:#d2fff9;font-size:12px;text-decoration:underline;cursor:pointer}#acoulysAuthGate .gate-foot{margin-top:18px;color:#777084;font-size:10px;letter-spacing:.5px}#acoulysAuthGate .profile-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px;text-align:left}#acoulysAuthGate .field{min-width:0}#acoulysAuthGate .field.full{grid-column:1/-1}#acoulysAuthGate .avatar-pick{display:flex;align-items:center;gap:14px;text-align:left;margin:0 auto 18px;max-width:360px}#acoulysAuthGate .avatar-preview{width:70px;height:70px;flex:0 0 70px;border-radius:50%;display:grid;place-items:center;overflow:hidden;background:linear-gradient(135deg,#ff4d6d,#7657ff,#27d6c4);color:white;font-size:26px;font-weight:900;border:2px solid #ffffff30}#acoulysAuthGate .avatar-preview img{width:100%;height:100%;object-fit:cover}#acoulysAuthGate .small-note{font-size:11px;color:#a9a0b9;line-height:1.5;margin:6px 0 0;text-align:left}@media(max-width:480px){#acoulysAuthGate{padding:10px}#acoulysAuthGate .gate-card{max-height:calc(100dvh - 20px);border-radius:21px;padding:22px 17px}#acoulysAuthGate .profile-grid{gap:10px}#acoulysAuthGate input,#acoulysAuthGate select{font-size:13px}}';
  document.head.appendChild(style);

  const gate = document.createElement("div");
  gate.id = "acoulysAuthGate";
  gate.setAttribute("role", "main");
  gate.innerHTML = "<section class='gate-card' aria-labelledby='gateTitle'><div class='gate-mark'>ACOULYS</div><div class='gate-spark' aria-hidden='true'></div><h1 id='gateTitle'>Make it. Loop it. Share it.</h1><p class='gate-sub' id='gateSubtitle'>Create an Acoulys account with your email and a password.</p><form id='gateForm'><div id='gateEmailWrap'><label for='gateEmail'>Email address</label><input id='gateEmail' type='email' inputmode='email' autocomplete='email' autocapitalize='none' spellcheck='false' placeholder='you@example.com' required><div id='signupPasswordWrap'><label for='signupPassword'>Create Acoulys password</label><input id='signupPassword' type='password' autocomplete='new-password' minlength='8' placeholder='At least 8 characters' required></div><div id='loginPasswordWrap' hidden><label for='loginPassword'>Acoulys password</label><input id='loginPassword' type='password' autocomplete='current-password' placeholder='Your Acoulys password'></div><p class='small-note'>Use a unique password for Acoulys, never your Google password.</p></div><button class='gate-primary' id='gateSubmit' type='submit'>Create account</button></form><button class='gate-secondary' id='gatePasswordSignIn' type='button'>Already have an Acoulys password? Sign in</button><button class='gate-secondary' id='gateForgotPassword' type='button' hidden>Forgot password?</button><div id='gateReset' hidden></div><p class='gate-status' id='gateStatus' role='status' aria-live='polite'></p><div id='gateProfile' hidden></div><div class='gate-foot'>MAKE IT. LOOP IT. SHARE IT. ✦</div></section>";
  document.body.appendChild(gate);

  const $ = id => document.getElementById(id);
  let selectedAvatar = "";
  let currentUser = null;

  function showGate() {
    gate.style.display = "flex";
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
  }
  function hideGate() {
    gate.style.display = "none";
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
  }
  function setStatus(message, isError = false) {
    $("gateStatus").textContent = message || "";
    $("gateStatus").style.color = isError ? "#ffb4c0" : "#d2fff9";
  }
  function paintUser(user) {
    const mini = document.querySelector(".profile-mini");
    if (!mini) return;
    const strong = mini.querySelector("#profileDisplayName") || mini.querySelector("strong");
    const muted = mini.querySelector("#profileDisplaySub") || mini.querySelector(".muted");
    const meta = user?.user_metadata || {};
    const email = user?.email || "";
    const display = meta.preferred_name || meta.display_name || (email.split("@")[0] || "Creator");
    // Leave the avatar alone. Profile settings loads the real image from
    // private Supabase Storage, and auth events can arrive after it renders.
    if (strong && (!strong.textContent || strong.textContent === "Your profile")) strong.textContent = display;
    // Keep long email addresses out of the narrow sidebar card.
    if (muted && (!muted.textContent || muted.textContent === "Make it yours ✦")) muted.textContent = "Your Acoulys profile";
  }
  function ageFromDob(value) {
    if (!value) return null;
    const birth = new Date(value + "T00:00:00");
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
    return age;
  }
  function renderProfile(user) {
    currentUser = user;
    $("gateForm").hidden = true;
    $("gateSubtitle").textContent = "Your account is ready. Let's set up your Acoulys profile.";
    $("gateProfile").hidden = false;
    $("gateProfile").innerHTML = "<div class='avatar-pick'><div class='avatar-preview' id='avatarPreview'>A</div><div class='field' style='flex:1'><label for='profileAvatar'>Profile picture (optional)</label><input id='profileAvatar' type='file' accept='image/*'><p class='small-note'>Choose a picture from your device. It will be resized before saving.</p></div></div><form id='profileForm'><div class='profile-grid'><div class='field'><label for='legalName'>Display name</label><input id='legalName' autocomplete='name' maxlength='40' placeholder='How people see you' required></div><div class='field'><label for='preferredName'>Name you love to be called</label><input id='preferredName' autocomplete='nickname' maxlength='40' placeholder='Your name or nickname' required></div><div class='field full'><label for='accountUsername'>Unique @username</label><input id='accountUsername' autocomplete='username' minlength='3' maxlength='24' pattern='[A-Za-z0-9_]+' placeholder='e.g. ivana_vee' required><p class='small-note'>Your @username is unique. Letters, numbers and underscores only.</p></div><div class='field'><label for='dob'>Date of birth</label><input id='dob' type='date' autocomplete='bday' required></div><div class='field'><label for='gender'>Gender (optional)</label><select id='gender'><option value='' selected>Prefer not to say</option><option value='female'>Female</option><option value='male'>Male</option><option value='nonbinary'>Non-binary</option><option value='genderfluid'>Genderfluid</option><option value='agender'>Agender</option><option value='self-describe'>Another identity</option></select></div><div class='field full'><label for='pronouns'>Pronouns (optional)</label><select id='pronouns'><option value='' selected>Prefer not to say</option><option value='she/her'>She / her</option><option value='he/him'>He / him</option><option value='they/them'>They / them</option><option value='she/they'>She / they</option><option value='he/they'>He / they</option><option value='any'>Any pronouns</option><option value='self-describe'>Other</option></select></div></div><p class='small-note'>Your date of birth helps calculate your age. Only share details you're comfortable providing. You can change your profile details later.</p><button class='gate-primary' id='saveProfile' type='submit'>Create my Acoulys profile</button></form>";
    const preview = $("avatarPreview");
    preview.textContent = (user?.email || "A").slice(0, 1).toUpperCase();
    $("profileAvatar").addEventListener("change", async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) { setStatus("Please choose an image file.", true); return; }
      if (file.size > 10 * 1024 * 1024) { setStatus("That image is over 10 MB. Choose a smaller image.", true); event.target.value = ""; return; }
      try {
        selectedAvatar = await resizeImage(file);
        preview.innerHTML = "";
        const img = document.createElement("img");
        img.src = selectedAvatar;
        img.alt = "Profile picture preview";
        preview.appendChild(img);
        setStatus("Profile picture ready.");
      } catch (error) {
        setStatus("That picture could not be opened. Try another image.", true);
      }
    });
    $("profileForm").addEventListener("submit", async event => {
      event.preventDefault();
      const button = $("saveProfile");
      button.disabled = true;
      const dob = $("dob").value;
      const age = ageFromDob(dob);
      try {
        if (age === null || age < 13 || age > 120) {
          setStatus("Enter a valid date of birth. Acoulys accounts are for people aged 13 and older.", true);
          return;
        }
        const displayName = $("legalName").value.trim();
        const username = $("accountUsername").value.trim().replace(/^@/, "");
        if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
          setStatus("Your @username must be 3 to 24 characters and use only letters, numbers or underscores.", true);
          return;
        }
        if (!displayName || displayName.length > 40) {
          setStatus("Enter an account name between 1 and 40 characters.", true);
          return;
        }
        setStatus("Checking whether those names are available…");
        const [usernameCheck, displayCheck] = await Promise.all([
          client.from("profiles").select("id").eq("username", username).neq("id", user.id).limit(1),
          client.from("profiles").select("id").eq("display_name", displayName).neq("id", user.id).limit(1)
        ]);
        if (usernameCheck.error) throw usernameCheck.error;
        if (displayCheck.error) throw displayCheck.error;
        if (usernameCheck.data?.length) {
          setStatus("That @username is already taken. Try another one.", true);
          $("accountUsername").focus();
          return;
        }
        if (displayCheck.data?.length) {
          setStatus("That account name is already taken. Choose a different one.", true);
          $("legalName").focus();
          return;
        }
        const metadata = {
          display_name: displayName,
          preferred_name: $("preferredName").value.trim(),
          username: username,
          date_of_birth: dob,
          age: age,
          gender: $("gender").value,
          pronouns: $("pronouns").value,
          profile_complete: true
        };
        if (!metadata.display_name || !metadata.preferred_name) {
          setStatus("Please fill in both name fields.", true);
          return;
        }
        setStatus("Saving your profile…");
        // Profile images belong in Supabase Storage. Base64 image data in
        // user_metadata is copied into JWT claims and can make request headers
        // exceed gateway limits (HTTP 431).
        const existingAvatar = user.user_metadata?.avatar_data || "";
        const avatarData = selectedAvatar || existingAvatar;
        let avatarPath = null;
        if (avatarData.startsWith("data:image/")) {
          const response = await fetch(avatarData);
          const avatarBlob = await response.blob();
          const extension = avatarBlob.type === "image/png" ? "png" : "jpg";
          avatarPath = user.id + "/profile/avatar-" + Date.now() + "." + extension;
          const { error: avatarUploadError } = await client.storage
            .from("musicali-media")
            .upload(avatarPath, avatarBlob, {
              contentType: avatarBlob.type || "image/jpeg",
              cacheControl: "3600",
              upsert: false
            });
          if (avatarUploadError) throw new Error("Your profile picture could not be saved: " + avatarUploadError.message);
        }
        // Explicitly clear any legacy Base64 avatar claim from older accounts.
        metadata.avatar_data = null;
        const { error: profileError } = await client.from("profiles")
          .update({ username: username, display_name: displayName, ...(avatarPath ? { avatar_path: avatarPath } : {}) })
          .eq("id", user.id);
        if (profileError) {
          if (profileError.code === "23505") throw new Error("That username or account name was just claimed. Please choose another.");
          throw profileError;
        }
        const { data, error } = await client.auth.updateUser({ data: metadata });
        if (error) throw error;
        currentUser = data.user || currentUser;
        paintUser(currentUser);
        setStatus("Your Acoulys profile is ready. Welcome in!");
        setTimeout(hideGate, 700);
      } catch (error) {
        setStatus(error?.message || "We couldn't save your profile. Please try again.", true);
      } finally {
        button.disabled = false;
      }
    });
  }
  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Could not decode image"));
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const size = 256;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          const side = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          resolve(canvas.toDataURL("image/jpeg", 0.68));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  if (!client) {
    showGate();
    setStatus("The sign-in service could not load. Refresh this page and try again.", true);
    return;
  }

  $("gatePasswordSignIn").addEventListener("click", async () => {
    const email = $("gateEmail").value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus("Enter your email address first.", true);
      $("gateEmail").focus();
      return;
    }
    if ($("loginPasswordWrap").hidden) {
      $("signupPasswordWrap").hidden = true;
      $("signupPassword").required = false;
      $("loginPasswordWrap").hidden = false;
      $("loginPassword").focus();
      $("gateSubmit").hidden = true;
      $("gateForgotPassword").hidden = false;
      $("gatePasswordSignIn").textContent = "Sign in with Acoulys password";
      setStatus("Enter your Acoulys password, then press the sign-in button again.");
      return;
    }
    const password = $("loginPassword").value;
    if (!password) { setStatus("Enter your Acoulys password.", true); $("loginPassword").focus(); return; }
    const button = $("gatePasswordSignIn");
    button.disabled = true;
    try {
      setStatus("Signing in…");
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data?.user) throw new Error("No account was returned. Please try again.");
      $("gateForgotPassword").hidden = true;
      if (data.user.user_metadata?.profile_complete) {
        paintUser(data.user);
        setStatus("You're signed in. Welcome back!");
        setTimeout(hideGate, 450);
      } else {
        renderProfile(data.user);
        setStatus("");
      }
    } catch (error) {
      setStatus(error?.message || "We couldn't sign you in. Check your email and Acoulys password.", true);
    } finally {
      button.disabled = false;
    }
  });
  $("gateForgotPassword").addEventListener("click", async () => {
    const email = $("gateEmail").value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus("Enter the email address for your Acoulys account first.", true);
      $("gateEmail").focus();
      return;
    }
    const button = $("gateForgotPassword");
    button.disabled = true;
    try {
      setStatus("Sending your password reset link…");
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: "https://factorydefaulth12.github.io/Musicali/"
      });
      if (error) throw error;
      setStatus("If an Acoulys account exists for that email, a password reset link has been sent. Check your inbox and spam folder.");
    } catch (error) {
      setStatus(error?.message || "We couldn't send a reset link. Please try again later.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("gateForm").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = $("gateSubmit");
    submit.disabled = true;
    try {
      const email = $("gateEmail").value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setStatus("Enter a valid email address.", true);
        return;
      }
      const password = $("signupPassword").value;
      if (password.length < 8) {
        setStatus("Your Acoulys password must be at least 8 characters.", true);
        $("signupPassword").focus();
        return;
      }
      setStatus("Creating your Acoulys account…");
      const { data, error } = await client.auth.signUp({ email, password });
      if (error) throw error;
      if (!data?.user) throw new Error("No account was returned. Please try again.");
      if (!data.session) {
        throw new Error("Supabase is still requiring email confirmation. Turn OFF Confirm email in Authentication → Providers → Email, save, then try again.");
      }
      if (data.user.user_metadata?.profile_complete) {
        paintUser(data.user);
        setStatus("You're signed in. Welcome back!");
        setTimeout(hideGate, 450);
      } else {
        renderProfile(data.user);
        setStatus("");
      }
    } catch (error) {
      setStatus(error?.message || "We could not create your account. Please try again.", true);
    } finally {
      submit.disabled = false;
    }
  });

  function renderPasswordReset() {
    showGate();
    $("gateForm").hidden = true;
    $("gatePasswordSignIn").hidden = true;
    $("gateForgotPassword").hidden = true;
    $("gateProfile").hidden = true;
    $("gateReset").hidden = false;
    $("gateSubtitle").textContent = "Choose a new password for your Acoulys account.";
    $("gateReset").innerHTML = "<form id='passwordResetForm'><div class='field'><label for='resetNewPassword'>New password</label><input id='resetNewPassword' type='password' autocomplete='new-password' minlength='8' required placeholder='At least 8 characters'></div><div class='field' style='margin-top:12px'><label for='resetConfirmPassword'>Confirm new password</label><input id='resetConfirmPassword' type='password' autocomplete='new-password' minlength='8' required placeholder='Enter it again'></div><button class='gate-primary' type='submit'>Save new password</button></form>";
    $("passwordResetForm").addEventListener("submit", async event => {
      event.preventDefault();
      const password = $("resetNewPassword").value;
      const confirm = $("resetConfirmPassword").value;
      if (password.length < 8) { setStatus("Your password must be at least 8 characters.", true); return; }
      if (password !== confirm) { setStatus("Those passwords don't match.", true); return; }
      const button = $("passwordResetForm").querySelector("button");
      button.disabled = true;
      try {
        setStatus("Updating your password…");
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        $("gateReset").hidden = true;
        $("gateSubtitle").textContent = "Your password has been updated.";
        setStatus("Password changed successfully. You're signed in!");
        setTimeout(hideGate, 900);
      } catch (error) {
        setStatus(error?.message || "We couldn't update your password. Open a fresh reset link and try again.", true);
      } finally {
        button.disabled = false;
      }
    });
  }

  function handleAuthenticatedUser(user) {
    if (!user) { showGate(); return; }
    currentUser = user;
    if (user.user_metadata?.profile_complete) {
      paintUser(user);
      hideGate();
    } else {
      showGate();
      renderProfile(user);
    }
  }
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY" && session?.user) {
      renderPasswordReset();
      return;
    }
    if (session?.user) handleAuthenticatedUser(session.user);
    else showGate();
  });
  showGate();
  client.auth.getSession().then(({ data, error }) => {
    if (error) { setStatus("Please sign in with your email to continue.", true); return; }
    if (data?.session?.user) handleAuthenticatedUser(data.session.user);  }).catch(error => {
    console.error("Acoulys session check failed:", error);
    setStatus("Please sign in with your email to continue.", true);
  });
  window.acoulysAuth = { client, open: showGate, close: hideGate };
})();