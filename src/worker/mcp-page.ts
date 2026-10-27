export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function consentPage(input: {
  email: string;
  clientName: string;
  redirectLabel: string;
  csrf: string;
}): string {
  const email = escapeHtml(input.email);
  const client = escapeHtml(input.clientName);
  const redirect = escapeHtml(input.redirectLabel);
  const csrf = escapeHtml(input.csrf);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Connect to INTx</title>
  <style>
    body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #f6f5f3; color: #1c1917; }
    main { max-width: 32rem; margin: 4rem auto; padding: 2rem; background: #fff; border: 1px solid #e7e5e4; border-radius: 16px; }
    h1 { font-size: 1.4rem; margin: 0 0 0.75rem; }
    p { margin: 0 0 0.75rem; }
    .muted { color: #57534e; }
    form { display: flex; gap: 0.75rem; margin-top: 1.25rem; }
    button, a.button { font: inherit; border-radius: 999px; padding: 0.45rem 1rem; text-decoration: none; }
    button { background: #1c1917; color: #fff; border: 0; cursor: pointer; }
    a.button { color: #1c1917; border: 1px solid #d6d3d1; }
    a.switch { color: #57534e; }
  </style>
</head>
<body>
  <main>
    <h1>Connect ${client}</h1>
    <p>${client} is asking to use INTx as <strong>${email}</strong>.</p>
    <p class="muted">Allowing it lets that client call the tools and agents this account has exposed to MCP. Results go back to the client. It will return to ${redirect}.</p>
    <form method="post" action="/authorize">
      <input type="hidden" name="csrf" value="${csrf}">
      <button type="submit" name="decision" value="allow">Allow</button>
      <button type="submit" name="decision" value="deny" style="background:#fff;color:#1c1917;border:1px solid #d6d3d1">Deny</button>
    </form>
    <p><a class="switch" href="/auth/login">Use a different Google account</a></p>
  </main>
</body>
</html>`;
}

export function continuePage(target: string): string {
  const url = escapeHtml(target);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0;url=${url}">
  <title>Returning to the client</title>
  <style>
    body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #f6f5f3; color: #1c1917; }
    main { max-width: 32rem; margin: 4rem auto; padding: 2rem; background: #fff; border: 1px solid #e7e5e4; border-radius: 16px; }
    h1 { font-size: 1.4rem; margin: 0 0 0.75rem; }
    a { color: #1c1917; }
  </style>
</head>
<body>
  <main>
    <h1>Returning to the client</h1>
    <p><a href="${url}">Continue</a></p>
  </main>
</body>
</html>`;
}

export function messagePage(title: string, text: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #f6f5f3; color: #1c1917; }
    main { max-width: 32rem; margin: 4rem auto; padding: 2rem; background: #fff; border: 1px solid #e7e5e4; border-radius: 16px; }
    h1 { font-size: 1.4rem; margin: 0 0 0.75rem; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(text)}</p>
  </main>
</body>
</html>`;
}
