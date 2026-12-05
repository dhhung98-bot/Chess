export function setupAccount(api, stored, remember, onChange) {
  const el = id => document.getElementById(id);
  const dialog = el('account-dialog');
  const form = el('account-form');
  const username = el('account-username');
  const password = el('account-password');
  const submit = el('account-submit');
  const switchMode = el('account-switch');
  const close = el('account-close');
  const open = el('account-open');
  const logout = el('account-logout');
  const name = el('account-name');
  const feedback = el('account-feedback');
  const status = el('account-status');
  let token = stored('account')?.token;
  let registering = false;

  function showAccount(accountName) {
    name.textContent = accountName;
    name.hidden = logout.hidden = !accountName;
    open.hidden = !!accountName;
    onChange();
  }

  function setMode(register) {
    registering = register;
    el('account-title').textContent = submit.textContent = register ? '註冊' : '登入';
    switchMode.textContent = register ? '回到登入' : '建立新帳號';
    password.autocomplete = register ? 'new-password' : 'current-password';
    password.value = '';
    feedback.textContent = register ? '帳號使用 3–16 個英數字，密碼至少 8 個字。' : '';
  }

  open.addEventListener('click', () => {
    status.textContent = '';
    setMode(false);
    dialog.showModal();
  });
  switchMode.addEventListener('click', () => {
    setMode(!registering);
    username.focus();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (submit.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => form.reset());

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const body = { username: username.value, password: password.value };
    for (const control of form.elements) control.disabled = true;
    feedback.textContent = '';
    try {
      if (registering) {
        await api('/auth/register', { method: 'POST', body });
        setMode(false);
        feedback.textContent = '註冊成功，請登入。';
      } else {
        const account = await api('/auth/login', { method: 'POST', body });
        token = account.token;
        remember('account', { token });
        showAccount(account.username);
        dialog.close();
        logout.focus();
      }
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      password.value = '';
      for (const control of form.elements) control.disabled = false;
      if (dialog.open) password.focus();
    }
  });

  logout.addEventListener('click', async () => {
    logout.disabled = true;
    status.textContent = '';
    try {
      await api('/auth/logout', { method: 'POST', token });
      token = null;
      remember('account', null);
      showAccount('');
      open.focus();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      logout.disabled = false;
    }
  });

  if (token) {
    open.disabled = true;
    api('/auth/session', { token }).then(account => showAccount(account.username)).catch(error => {
      if (error.status === 401) {
        token = null;
        remember('account', null);
        showAccount('');
      } else {
        status.textContent = error.message;
        onChange();
      }
    }).finally(() => { open.disabled = false; });
  } else onChange();
}
