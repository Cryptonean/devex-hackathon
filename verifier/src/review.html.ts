// The review page: lists claims and lets the admin approve one by hand, as
// committee member 2. A claim also needs another member's approval; when it
// has none the page says so instead of offering the button. The page holds no
// data itself; it asks for the admin token and sends it as a bearer token to
// /api/review. Everything is written with textContent.

export function reviewHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Seedproof claim review</title>
<style nonce="${nonce}">
  body { font: 15px/1.5 ui-serif, Georgia, serif; background: #f4efe3; color: #1f3d2b; margin: 2rem; }
  h1 { font-weight: 600; }
  table { border-collapse: collapse; width: 100%; background: #fffdf7; }
  th, td { border: 1px solid #d8cfb8; padding: .4rem .6rem; text-align: left; vertical-align: top; }
  code { font: 13px ui-monospace, monospace; word-break: break-all; }
  button { font: inherit; padding: .3rem .8rem; border: 2px solid #1f3d2b; background: #fff; cursor: pointer; }
  button:focus-visible, input:focus-visible { outline: 3px solid #6b4a2b; outline-offset: 2px; }
  #msg { color: #b5432f; }
</style>
</head>
<body>
<h1>Claim review</h1>
<form id="login"><label>Admin token <input id="token" type="password" autocomplete="off"></label> <button>Show claims</button></form>
<p id="msg" role="status"></p>
<table hidden id="claims"><thead><tr><th>When</th><th>Batch / bag</th><th>Farmer</th><th>Decision</th><th>Committee</th><th>Reasons</th><th></th></tr></thead><tbody></tbody></table>
<script nonce="${nonce}">
const $ = (id) => document.getElementById(id);
const auth = () => ({ Authorization: "Bearer " + sessionStorage.getItem("reviewToken") });
const cell = (row, text, mono) => {
  const td = row.insertCell();
  const el = mono ? document.createElement("code") : td;
  el.textContent = text;
  if (mono) td.append(el);
  return td;
};
async function load() {
  $("msg").textContent = "";
  const res = await fetch("/api/review", { headers: auth() });
  const body = await res.json();
  if (!res.ok) { $("msg").textContent = body.error; return; }
  const tbody = $("claims").tBodies[0];
  tbody.replaceChildren();
  for (const c of body.claims.slice().reverse()) {
    const row = tbody.insertRow();
    cell(row, new Date(c.createdAt).toLocaleString());
    cell(row, c.batchName.slice(0, 16) + "… / " + c.index, true);
    cell(row, c.farmer.slice(0, 16) + "…", true);
    const members = c.committee ? c.committee.members : [];
    const votes = c.votes || [];
    cell(row, c.decision.decision + " (" + votes.length + " of 3 signed)");
    cell(row, members.map((m) => m.name + ": " + m.vote).join("; ") || "No committee (older claim)");
    cell(row, c.decision.reasons.join(" "));
    const td = row.insertCell();
    if (!members.some((m) => m.member !== 2 && m.vote === "approve")) {
      td.textContent = "No second member approved: the desk votes as member 2 only, so it cannot approve this claim.";
    } else if (c.decision.decision !== "approved") {
      const b = document.createElement("button");
      b.textContent = "Approve";
      b.onclick = async () => {
        const r = await fetch("/api/review/" + encodeURIComponent(c.id) + "/approve", { method: "POST", headers: auth() });
        if (!r.ok) { $("msg").textContent = (await r.json()).error; return; }
        load();
      };
      td.append(b);
    }
  }
  $("claims").hidden = false;
}
$("login").onsubmit = (e) => { e.preventDefault(); sessionStorage.setItem("reviewToken", $("token").value); load(); };
if (sessionStorage.getItem("reviewToken")) load();
</script>
</body>
</html>`;
}
