
// ---------- Auth / Admin ----------
async function handleBootstrap(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bootKey = await sha256Hex(`bootstrap|${ip}`);
  const bootSince = new Date(Date.now() - 15 * 60000).toISOString();
  const bootFails = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM login_attempts WHERE attempt_key = ? AND success = 0 AND attempted_at > ?'
  ).bind(bootKey, bootSince).first();
  if (bootFails && Number(bootFails.c) >= 10) {
    return jsonResp({ error: 'Thử bootstrap quá nhiều lần. Thử lại sau 15 phút.' }, 429, request, env);
  }
  if (!isAuthToken(request, env)) {
    await env.DB.prepare('INSERT INTO login_attempts (attempt_key, attempted_at, success) VALUES (?, ?, 0)')
      .bind(bootKey, nowISO()).run();
    return jsonResp({ error: 'Sai AUTH_TOKEN. Chỉ dùng AUTH_TOKEN một lần để tạo admin đầu tiên.' }, 401, request, env);
  }
  const body = await readJson(request) || {};
    if(body.__bodyTooLarge)return jsonResp({error:'Dữ liệu vượt giới hạn.'},413,request,env);
  const username = String(body.username || '').trim().toLowerCase();
  const displayName = String(body.display_name || '').trim().slice(0, 80) || username;
  const password = String(body.password || '');
  if (!validUsername(username)) return jsonResp({ error: 'Tên đăng nhập gồm 3-32 ký tự: chữ thường, số, dấu chấm, gạch dưới, gạch ngang.' }, 400, request, env);
  if (!validPassword(password)) return jsonResp({ error: 'Mật khẩu phải từ 8 ký tự.' }, 400, request, env);
  const pw = await hashPassword(password);
  const id = randomId('usr'); const now = nowISO();
  const res = await env.DB.prepare(
    `INSERT INTO accounts (id, username, display_name, role, password_hash, password_salt,
       password_iterations, must_change_password, disabled, created_by, created_at, updated_at)
     SELECT ?, ?, ?, 'admin', ?, ?, ?, 0, 0, 'bootstrap', ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM accounts)`
  ).bind(id, username, displayName, pw.hash, pw.salt, pw.iterations, now, now).run();
  const changes = Number(res && res.meta && res.meta.changes) || 0;
  if (!changes) return jsonResp({ error: 'Đã có tài khoản admin. Đường tạo admin đầu tiên đã khóa.' }, 409, request, env);
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first();
  const session = await createSession(env, id);
  await writeLog(env, id, 'admin_bootstrap', username);
  return jsonResp({ ok: true, token: session.token, expires_at: session.expires_at, user: publicUser(account) }, 201, request, env);
}
async function handleLogin(request, env) {
  const body = await readJson(request) || {};
    if(body.__bodyTooLarge)return jsonResp({error:'Dữ liệu vượt giới hạn.'},413,request,env);
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const attemptKey = await sha256Hex(`${username}|${ip}`);
  const ipKey = await sha256Hex(`ip|${ip}`);
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const fails = await env.DB.prepare(
    'SELECT COUNT(*) AS c, MAX(attempted_at) AS latest FROM login_attempts WHERE attempt_key = ? AND success = 0 AND attempted_at > ?'
  ).bind(attemptKey, since).first();
  const ipFails = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM login_attempts WHERE attempt_key = ? AND success = 0 AND attempted_at > ?'
  ).bind(ipKey, since).first();
  if ((fails && Number(fails.c) >= 10) || (ipFails && Number(ipFails.c) >= 40)) {
    return jsonResp({ error: 'Đăng nhập sai quá nhiều lần. Thử lại sau 15 phút.' }, 429, request, env);
  }
  if(fails && Number(fails.c)>=5){
    const wait=Math.ceil((Date.parse(fails.latest)+1000*2**(fails.c-5)-Date.now())/1000);
    if(wait>0)return jsonResp({error:'Thử lại sau '+wait+' giây.',retry_after:wait},429,request,env);
  }
  const account = validUsername(username)
    ? await env.DB.prepare('SELECT * FROM accounts WHERE username = ?').bind(username).first()
    : null;
  const DUMMY_SALT_B64 = 'AAAAAAAAAAAAAAAAAAAAAA==';
  const ok = account
    ? await verifyPassword(password, account)
    : (await hashPassword(password || 'dummy', DUMMY_SALT_B64, PBKDF2_ITERATIONS), false);
  const attemptAt = nowISO();
  if (!ok) {
    const logStmts = [
      env.DB.prepare('INSERT INTO login_attempts (attempt_key, attempted_at, success) VALUES (?, ?, 0)').bind(attemptKey, attemptAt),
    ];
    logStmts.push(env.DB.prepare('INSERT INTO login_attempts (attempt_key, attempted_at, success) VALUES (?, ?, 0)').bind(ipKey, attemptAt));
    await env.DB.batch(logStmts);
    return jsonResp({ error: 'Sai tên đăng nhập hoặc mật khẩu.' }, 401, request, env);
  }
  if (account.disabled) return jsonResp({ error: 'Tài khoản đã bị khóa. Liên hệ admin.' }, 403, request, env);
  // Đăng nhập thành công: xóa các lần sai trước đó của tài khoản/IP này.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_attempts WHERE attempt_key = ? AND success = 0').bind(attemptKey),
    env.DB.prepare('INSERT INTO login_attempts (attempt_key, attempted_at, success) VALUES (?, ?, 1)').bind(attemptKey, attemptAt),
  ]);
  const now = nowISO();
  await env.DB.prepare('UPDATE accounts SET last_login_at = ?, updated_at = ? WHERE id = ?')
    .bind(now, now, account.id).run();
  account.last_login_at = now;
  const session = await createSession(env, account.id);
  return jsonResp({ ok: true, token: session.token, expires_at: session.expires_at, user: publicUser(account) }, 200, request, env);
}
async function handleAdminUsers(request, env, account, path) {
  if (account.role !== 'admin') return jsonResp({ error: 'Chỉ admin mới quản lý tài khoản.' }, 403, request, env);
  if (request.method === 'GET' && path === '/api/admin/users') {
    const res = await env.DB.prepare(
      `SELECT id, username, display_name, role, must_change_password, disabled,
              created_at, updated_at, last_login_at
       FROM accounts ORDER BY role DESC, username ASC`).all();
    return jsonResp({ ok: true, users: (res.results || []).map(publicUser) }, 200, request, env);
  }
  if (request.method === 'POST' && path === '/api/admin/users') {
    const body = await readJson(request) || {};
    if(body.__bodyTooLarge)return jsonResp({error:'Dữ liệu vượt giới hạn.'},413,request,env);
    const username = String(body.username || '').trim().toLowerCase();
    const displayName = String(body.display_name || '').trim().slice(0, 80) || username;
    const password = String(body.password || '');
    if (!validUsername(username)) return jsonResp({ error: 'Tên đăng nhập gồm 3-32 ký tự: chữ thường, số, dấu chấm, gạch dưới, gạch ngang.' }, 400, request, env);
    if (!validPassword(password)) return jsonResp({ error: 'Mật khẩu tạm phải từ 8 ký tự.' }, 400, request, env);
    const pw = await hashPassword(password);
    const id = randomId('usr'); const now = nowISO();
    try {
      await env.DB.prepare(
        `INSERT INTO accounts (id, username, display_name, role, password_hash, password_salt,
           password_iterations, must_change_password, disabled, created_by, created_at, updated_at)
         VALUES (?, ?, ?, 'user', ?, ?, ?, 1, 0, ?, ?, ?)`
      ).bind(id, username, displayName, pw.hash, pw.salt, pw.iterations, account.id, now, now).run();
    } catch (err) {
      if (String(err && err.message).includes('UNIQUE')) {
        return jsonResp({ error: 'Tên đăng nhập đã tồn tại.' }, 409, request, env);
      }
      throw err;
    }
    const created = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first();
    await writeLog(env, account.id, 'admin_create_user', username);
    return jsonResp({ ok: true, user: publicUser(created) }, 201, request, env);
  }
  const m = path.match(/^\/api\/admin\/users\/([^/]+)(\/reset-password)?$/);
  if (!m) return jsonResp({ error: 'Endpoint quản trị không tồn tại.' }, 404, request, env);
  let targetId; try { targetId = decodeURIComponent(m[1]); } catch (_) { return jsonResp({ error: 'ID tài khoản không hợp lệ.' }, 400, request, env); }
  const target = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(targetId).first();
  if (!target) return jsonResp({ error: 'Không tìm thấy tài khoản.' }, 404, request, env);
  if (request.method === 'POST' && m[2]) {
    if (target.id === account.id) return jsonResp({ error: 'Admin tự đổi mật khẩu trong phần Tài khoản.' }, 400, request, env);
    const body = await readJson(request) || {};
    if(body.__bodyTooLarge)return jsonResp({error:'Dữ liệu vượt giới hạn.'},413,request,env);
    const password = String(body.password || '');
    if (!validPassword(password)) return jsonResp({ error: 'Mật khẩu tạm phải từ 8 ký tự.' }, 400, request, env);
    const pw = await hashPassword(password); const now = nowISO();
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE accounts SET password_hash = ?, password_salt = ?, password_iterations = ?,
           must_change_password = 1, updated_at = ? WHERE id = ?`
      ).bind(pw.hash, pw.salt, pw.iterations, now, targetId),
      env.DB.prepare('DELETE FROM link_codes WHERE account_id = ?').bind(targetId),
      env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(targetId),
      env.DB.prepare('DELETE FROM telegram_links WHERE account_id = ?').bind(targetId),
    ]);
    await writeLog(env, account.id, 'admin_reset_password', target.username);
    return jsonResp({ ok: true, user: publicUser({ ...target, must_change_password: 1 }) }, 200, request, env);
  }
  if (request.method === 'PATCH' && !m[2]) {
    const body = await readJson(request) || {};
    if(body.__bodyTooLarge)return jsonResp({error:'Dữ liệu vượt giới hạn.'},413,request,env);
    const displayName = body.display_name === undefined
      ? target.display_name : String(body.display_name || '').trim().slice(0, 80);
    let disabled = Boolean(target.disabled);
    if (body.disabled !== undefined) {
      if ([true,1,'true'].includes(body.disabled)) disabled = true;
      else if ([false,0,'false'].includes(body.disabled)) disabled = false;
      else return jsonResp({error:'disabled chỉ nhận true, false, "true", "false", 1 hoặc 0.'},400,request,env);
    }
    const role = body.role === undefined ? target.role : String(body.role || '').trim().toLowerCase();
    if (role !== 'admin' && role !== 'user') {
      return jsonResp({ error: 'Vai trò không hợp lệ (chỉ chấp nhận "user" hoặc "admin").' }, 400, request, env);
    }
    if (target.id === account.id && disabled) {
      return jsonResp({ error: 'Không tự khóa tài khoản admin đang đăng nhập.' }, 400, request, env);
    }
    if (target.id === account.id && role !== 'admin') {
      return jsonResp({ error: 'Không tự hạ quyền tài khoản admin đang đăng nhập.' }, 400, request, env);
    }
    const losingActiveAdmin = target.role === 'admin' && !target.disabled && (disabled || role !== 'admin');
    if (losingActiveAdmin) {
      const admCnt = await env.DB.prepare(
        "SELECT COUNT(*) AS c FROM accounts WHERE role = 'admin' AND disabled = 0"
      ).first();
      if (!admCnt || Number(admCnt.c) <= 1) {
        return jsonResp({ error: 'Không thể khóa hoặc hạ quyền tài khoản admin hoạt động cuối cùng.' }, 400, request, env);
      }
    }
    const now = nowISO();
    const stmts = [env.DB.prepare('UPDATE accounts SET display_name = ?, role = ?, disabled = ?, updated_at = ? WHERE id = ?')
      .bind(displayName || target.username, role, disabled ? 1 : 0, now, targetId)];
    if (disabled) {
      stmts.push(env.DB.prepare('DELETE FROM link_codes WHERE account_id = ?').bind(targetId));
      stmts.push(env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(targetId));
      stmts.push(env.DB.prepare('DELETE FROM telegram_links WHERE account_id = ?').bind(targetId));
    }
    await env.DB.batch(stmts);
    await writeLog(env, account.id, disabled ? 'admin_disable_user' : 'admin_update_user', target.username);
    const updated = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(targetId).first();
    return jsonResp({ ok: true, user: publicUser(updated) }, 200, request, env);
  }
  return jsonResp({ error: 'Endpoint quản trị không tồn tại.' }, 404, request, env);
}
