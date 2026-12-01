export function setupAdminUsers(fetcher) {
 const get = id => document.getElementById(id);
 const panel = get("adminUsers"), list = get("adminUserList"), notice = get("adminUserStatus");
 const form = get("adminUserCreate"), refresh = get("adminUserRefresh");
 let busy = false, generation = 0;

 async function request(path,payload) {
  const response = await fetcher("/admin/"+path,{
   cache:"no-store",
   ...(payload?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}:{})
  });
  const result = await response.json();
  if (response.ok) return result;
  const messages = {
   duplicate_login:"この社員IDはすでに登録されています。",
   unauthorized:"ログインの有効期限が切れました。",
   forbidden:"管理者として再ログインしてください。",
   not_found:"対象の社員が見つかりません。"
  };
  throw Error(messages[result.error]||"処理を確認できませんでした。社員一覧を再読み込みしてください。");
 }
 function clear() {
  generation++;
  form.reset();
  list.replaceChildren();
  notice.textContent = "";
 }
 function render(user) {
  const row = document.createElement("div");
  row.className = "item";
  const title = document.createElement("strong");
  title.textContent = user.display_name+"（"+user.login_id+"）";
  const state = document.createElement("p");
  state.className = "muted";
  state.textContent = (user.role==="admin"?"管理者":"一般社員")+" ／ "+(user.active?"利用中":"停止中")+
   (user.must_change_password?" ／ 初回パスワード変更待ち":"");
  row.append(title,state);
  if (user.role==="employee") {
   const reset = document.createElement("form");
   const label = document.createElement("label");
   label.textContent = "再設定する初期パスワード";
   const password = document.createElement("input");
   password.type = "password";
   password.autocomplete = "new-password";
   password.required = true;
   password.maxLength = 128;
   label.append(password);
   const resetButton = document.createElement("button");
   resetButton.className = "btn alt";
   resetButton.textContent = "パスワードを再設定";
   reset.append(label,resetButton);
   reset.onsubmit = event => {
    event.preventDefault();
    if (busy||!confirm(user.display_name+" のパスワードを再設定しますか？ログイン中の端末は再ログインが必要になります。")) return;
    const value = password.value;
    password.value = "";
    return run(()=>request("reset-password",{id:user.id,password:value}),"パスワードを再設定しました。");
   };
   const toggle = document.createElement("button");
   toggle.type = "button";
   toggle.className = "btn alt";
   const action = user.active?"利用停止":"利用再開";
   toggle.textContent = action;
   toggle.onclick = () => {
    if (busy||!confirm(user.display_name+" のアカウントを"+action+"しますか？保存済みの日報は保持されます。")) return;
    return run(()=>request("set-active",{id:user.id,active:!user.active}),action+"しました。");
   };
   row.append(reset,toggle);
  }
  return row;
 }
 async function run(mutate,message="") {
  if (busy||!panel.open) return;
  busy = true;
  refresh.disabled = true;
  const requestGeneration = generation;
  notice.textContent = "処理中…";
  try {
   if (mutate) await mutate();
   const {users} = await request("users");
   if (requestGeneration!==generation) return;
   list.replaceChildren(...users.map(render));
   notice.textContent = message||"社員一覧を更新しました。";
  } catch(error) {
   if (requestGeneration===generation) notice.textContent = error.message;
  } finally {
   busy = false;
   refresh.disabled = false;
   if (panel.open&&requestGeneration!==generation) void run();
  }
 }
 form.onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const payload = {
   display_name:get("adminUserName").value.trim(),
   login_id:get("adminUserId").value.trim(),
   password:get("adminUserPassword").value
  };
  if (!payload.display_name||!/^[A-Za-z0-9_-]{1,64}$/.test(payload.login_id)||!payload.password) {
   notice.textContent = "社員名・社員ID・初期パスワードを確認してください。";
   return;
  }
  if (!confirm(payload.display_name+" を一般社員として登録しますか？")) return;
  get("adminUserPassword").value = "";
  return run(async()=>{
   await request("users",payload);
   form.reset();
  },"社員を登録しました。初回ログイン時にパスワード変更が必要です。");
 };
 refresh.onclick = () => run();
 panel.ontoggle = () => panel.open?run():clear();
 panel.hidden = false;
 return () => { panel.open = false; clear(); };
}
