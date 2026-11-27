(() => {
 const db=()=>window.acoulysAuth?.client||window.acoulysSupabase||null;
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 async function account(){
  const client=db();if(!client)throw new Error("Account service is loading. Refresh and try again.");
  const {data,error}=await client.auth.getUser();if(error)throw error;
  if(!data?.user)throw new Error("Sign in to edit your profile.");
  return {client,user:data.user};
 }
 async function profile(){
  const a=await account();
  const {data,error}=await a.client.from("profiles").select("username,display_name,bio,avatar_path,banner_path,website_url,pronouns,name_changed_at,username_changed_at").eq("id",a.user.id).maybeSingle();
  if(error)throw error;if(!data)throw new Error("Your profile has not been created yet.");
  return {...a,profile:data};
 }
 async function imageUrl(client,path){
  if(!path)return "";
  const {data,error}=await client.storage.from("musicali-media").createSignedUrl(path,3600);
  if(error){console.warn(error.message);return "";}return data?.signedUrl||"";
 }
 async function refreshMini(){
  try{
   const a=await profile(),p=a.profile;
   if($("profileDisplayName"))$("profileDisplayName").textContent=p.display_name||"Your profile";
   if($("profileDisplaySub"))$("profileDisplaySub").textContent=(p.username?"@"+p.username:"")+(p.pronouns?" · "+p.pronouns:"");
   const url=await imageUrl(a.client,p.avatar_path);
   document.querySelectorAll(".profile-avatar").forEach(el=>{
    el.replaceChildren();if(url){const img=document.createElement("img");img.src=url;img.alt="";el.appendChild(img)}else el.textContent=(p.display_name||"A").slice(0,1).toUpperCase();
   });
  }catch(e){console.info("Profile preview:",e.message)}
 }
 function crop(file,ratio,width){
  return new Promise((resolve,reject)=>{
   const reader=new FileReader();reader.onerror=()=>reject(new Error("Could not read image."));
   reader.onload=()=>{
    const im=new Image();im.onerror=()=>reject(new Error("Could not open image."));
    im.onload=()=>{
     const w=Math.min(width,im.width),h=Math.round(w/ratio),scale=Math.max(w/im.width,h/im.height);
     const sw=w/scale,sh=h/scale,canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
     canvas.getContext("2d").drawImage(im,(im.width-sw)/2,(im.height-sh)/2,sw,sh,0,0,w,h);
     canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("Image crop failed.")),"image/jpeg",.88);
    };im.src=reader.result;
   };reader.readAsDataURL(file);
  });
 }
 async function upload(client,user,file,kind){
  if(!file)return null;
  if(!file.type.startsWith("image/")||file.size>12*1024*1024)throw new Error("Choose an image under 12 MB.");
  const blob=await crop(file,kind==="avatar"?1:3.2,kind==="avatar"?512:1280);
  const path=user.id+"/profile/"+kind+"-"+Date.now()+".jpg";
  const {error}=await client.storage.from("musicali-media").upload(path,blob,{contentType:"image/jpeg",cacheControl:"3600",upsert:false});
  if(error)throw error;return path;
 }
 async function openEditor(){
  let a;try{a=await profile()}catch(e){window.toast?.(e.message);if(/sign in/i.test(e.message))window.acoulysAuth?.open();return}
  const p=a.profile,client=a.client,user=a.user;
  document.getElementById("acProfileEditor")?.remove();
  const modal=document.createElement("div");modal.id="acProfileEditor";modal.className="profile-edit-modal";
  modal.innerHTML='<section class="profile-edit-card-modal" role="dialog" aria-modal="true" aria-labelledby="acProfileTitle"><header style="display:flex;justify-content:space-between;align-items:center;gap:12px"><div><div class="eyebrow">YOUR PROFILE</div><h2 id="acProfileTitle">Edit profile</h2><p>Manage your public identity and profile look.</p></div><button class="pill" data-close aria-label="Close">✕</button></header><div class="profile-visual-preview" id="acBannerPreview"><img id="acAvatarPreview" class="profile-avatar-preview" alt="Avatar preview"></div><div class="profile-field-grid"><div class="profile-field-full"><label for="acBannerFile">Profile banner / background</label><input id="acBannerFile" type="file" accept="image/*"><small class="muted">Wide image, cropped to a banner.</small></div><div class="profile-field-full"><label for="acAvatarFile">Profile photo / avatar</label><input id="acAvatarFile" type="file" accept="image/*"><small class="muted">Cropped to a circle.</small></div><div><label for="acDisplayName">Name</label><input id="acDisplayName" maxlength="40" required></div><div><label for="acUsername">Username</label><input id="acUsername" maxlength="24" minlength="3" pattern="[A-Za-z0-9_]+" required><small class="muted">Your @handle and profile URL.</small></div><div class="profile-field-full"><label for="acBio">Bio <span id="acBioCount">0/80</span></label><textarea id="acBio" maxlength="80" placeholder="Tell people a little about you…"></textarea></div><div><label for="acPronouns">Pronouns</label><select id="acPronouns"><option value="">Prefer not to say</option><option>she/her</option><option>he/him</option><option>they/them</option><option>she/they</option><option>he/they</option><option>any pronouns</option><option>other</option></select></div><div><label for="acWebsite">Website / link</label><input id="acWebsite" type="url" placeholder="https://…"></div></div><p class="muted" id="acProfileStatus" role="status" aria-live="polite"></p><footer style="display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap;margin-top:14px"><button class="pill" data-close>Cancel</button><button class="gradient-btn" id="acProfileSave">Save changes</button></footer></section>';
  document.body.appendChild(modal);
  const el=id=>modal.querySelector("#"+id),close=()=>modal.remove();
  modal.querySelectorAll("[data-close]").forEach(b=>b.onclick=close);modal.onclick=e=>{if(e.target===modal)close()};
  el("acDisplayName").value=p.display_name||"";el("acUsername").value=p.username||"";el("acBio").value=p.bio||"";el("acPronouns").value=p.pronouns||"";el("acWebsite").value=p.website_url||"";
  el("acBioCount").textContent=el("acBio").value.length+"/80";el("acBio").oninput=()=>el("acBioCount").textContent=el("acBio").value.length+"/80";
  let avatarFile=null,bannerFile=null;
  const avatar=await imageUrl(client,p.avatar_path),banner=await imageUrl(client,p.banner_path);
  if(avatar)el("acAvatarPreview").src=avatar;if(banner)el("acBannerPreview").style.backgroundImage="url('"+banner+"')";
  el("acAvatarFile").onchange=e=>{avatarFile=e.target.files?.[0]||null;if(avatarFile)el("acAvatarPreview").src=URL.createObjectURL(avatarFile)};
  el("acBannerFile").onchange=e=>{bannerFile=e.target.files?.[0]||null;if(bannerFile)el("acBannerPreview").style.backgroundImage="url('"+URL.createObjectURL(bannerFile)+"')"};
  el("acProfileSave").onclick=async()=>{
   const button=el("acProfileSave"),status=el("acProfileStatus");button.disabled=true;status.textContent="Checking your details…";
   try{
    const name=el("acDisplayName").value.trim(),username=el("acUsername").value.trim().replace(/^@/,""),bio=el("acBio").value.trim(),pronouns=el("acPronouns").value,website=el("acWebsite").value.trim();
    if(!name||name.length>40)throw new Error("Name must be 1–40 characters.");
    if(!/^[A-Za-z0-9_]{3,24}$/.test(username))throw new Error("Username must be 3–24 letters, numbers or underscores.");
    if(bio.length>80)throw new Error("Bio must be 80 characters or fewer.");
    if(website&&!/^https:\/\//i.test(website))throw new Error("Website links must start with https://");
    const now=Date.now(),nameChanged=name.toLowerCase()!==(p.display_name||"").toLowerCase(),userChanged=username.toLowerCase()!==(p.username||"").toLowerCase();
    if(nameChanged&&p.name_changed_at&&now-new Date(p.name_changed_at).getTime()<7*86400000)throw new Error("You can change your name once every 7 days.");
    if(userChanged&&p.username_changed_at&&now-new Date(p.username_changed_at).getTime()<30*86400000)throw new Error("You can change your username once every 30 days.");
    const [n,u]=await Promise.all([client.from("profiles").select("id").ilike("display_name",name).neq("id",user.id).limit(1),client.from("profiles").select("id").ilike("username",username).neq("id",user.id).limit(1)]);
    if(n.error)throw n.error;if(u.error)throw u.error;if(n.data?.length)throw new Error("That display name is already taken.");if(u.data?.length)throw new Error("That username is already taken.");
    let avatarPath=p.avatar_path||null,bannerPath=p.banner_path||null;
    if(avatarFile)avatarPath=await upload(client,user,avatarFile,"avatar");if(bannerFile)bannerPath=await upload(client,user,bannerFile,"banner");
    const patch={display_name:name,username,bio,pronouns,website_url:website||null,avatar_path:avatarPath,banner_path:bannerPath};
    if(nameChanged)patch.name_changed_at=new Date().toISOString();if(userChanged)patch.username_changed_at=new Date().toISOString();
    const {error}=await client.from("profiles").update(patch).eq("id",user.id);
    if(error?.code==="23505")throw new Error("That name or username was just claimed. Choose another.");if(error)throw error;
    try{await client.auth.updateUser({data:{display_name:name,preferred_name:name,username}})}catch(metadataError){console.warn("Profile saved, but auth display metadata did not refresh:",metadataError)}
    try{localStorage.setItem("musicali-profile-name",name)}catch(_){}
    await refreshMini();close();window.toast?.("Your profile has been updated ✨");
    if(window.acoulysSocial?.refresh)await window.acoulysSocial.refresh();
    if(window.renderPage&&document.getElementById("appView")?.style.display!=="none")await window.renderPage("Profile");
   }catch(e){status.textContent=e.message||"Could not save your profile."}finally{button.disabled=false}
  };
 }
 const oldRender=window.renderPage;
 if(typeof oldRender==="function"){
  window.renderPage=async function(page){
   await oldRender(page);if(page!=="Profile")return;
   const view=$("appView");if(!view)return;view.innerHTML='<div class="empty">Loading your profile…</div>';
   try{
    const a=await profile(),p=a.profile,client=a.client,user=a.user,avatar=await imageUrl(client,p.avatar_path),banner=await imageUrl(client,p.banner_path);
    const [postsResult,followersResult,followingResult]=await Promise.all([
     client.from("posts").select("id,caption,media_type,created_at").eq("user_id",user.id).order("created_at",{ascending:false}).limit(30),
     client.from("follows").select("follower_id",{count:"exact",head:true}).eq("following_id",user.id),
     client.from("follows").select("following_id",{count:"exact",head:true}).eq("follower_id",user.id)
    ]);
    if(postsResult.error)throw postsResult.error;
    const posts=postsResult.data||[];
    view.innerHTML='<div class="profile-page-banner" style="'+(banner?'background-image:url(&quot;'+esc(banner)+'&quot;)':'')+'"></div><div class="profile-page-head"><img class="profile-page-avatar" src="'+esc(avatar)+'" alt="Profile photo" onerror="this.style.visibility=\'hidden\'"><div style="min-width:0;flex:1;padding-bottom:8px"><h1 style="margin:0">'+esc(p.display_name)+'</h1><div class="muted">@'+esc(p.username)+(p.pronouns?' · '+esc(p.pronouns):'')+'</div></div><button class="gradient-btn" id="profilePageEdit">Edit profile</button></div><div class="post" style="padding:18px;margin:16px 0"><p class="profile-page-bio">'+esc(p.bio||"Add a bio to introduce yourself.")+'</p>'+(p.website_url?'<a class="text-btn" href="'+esc(p.website_url)+'" target="_blank" rel="noopener noreferrer">'+esc(p.website_url)+'</a>':'')+'<div style="display:flex;gap:18px;margin-top:12px"><span><strong>'+(followersResult.count||0)+'</strong> <small class="muted">followers</small></span><span><strong>'+(followingResult.count||0)+'</strong> <small class="muted">following</small></span><span><strong>'+posts.length+'</strong> <small class="muted">posts</small></span></div></div><div class="section-head"><h2>Your posts</h2><span class="muted">Latest 30</span></div>'+(posts.length?'<div class="feed">'+posts.map(post=>'<article class="post"><div class="post-body"><small class="muted">'+esc((post.media_type||"post").toUpperCase())+' · '+esc(new Date(post.created_at).toLocaleDateString())+'</small><p style="white-space:pre-wrap">'+esc(post.caption||"")+'</p></div></article>').join("")+'</div>':'<div class="empty">Your published posts will appear here.</div>');
    $("profilePageEdit")?.addEventListener("click",openEditor);
   }catch(e){view.innerHTML='<div class="empty"><h3>Profile unavailable</h3><p>'+esc(e.message)+'</p><button class="gradient-btn" id="profileSignIn">Sign in</button></div>';$("profileSignIn")?.addEventListener("click",()=>window.acoulysAuth?.open())}
  };
 }
 window.openProfileEditor=openEditor;
 window.refreshAcoulysProfile=refreshMini;
 document.addEventListener("acoulys-user-ready",refreshMini);
 if($("profileEditButton")) $("profileEditButton").onclick=e=>{e.stopPropagation();openEditor()};
 const oldPhotoInput=$("profilePhotoInput");
 if(oldPhotoInput){
  const input=oldPhotoInput.cloneNode(true);oldPhotoInput.replaceWith(input);
  input.onchange=async e=>{
   const file=e.target.files?.[0];if(!file)return;
   try{
    const a=await account(),path=await upload(a.client,a.user,file,"avatar");
    const {error}=await a.client.from("profiles").update({avatar_path:path}).eq("id",a.user.id);
    if(error)throw error;await refreshMini();window.toast?.("Profile photo updated ✨");
   }catch(err){window.toast?.("Could not update photo: "+err.message)}
   input.value="";
  };
 }
 refreshMini();

})();