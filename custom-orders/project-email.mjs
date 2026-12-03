import { emailAddress, encodePdf, getReturnedPdf, replyDomain, resend } from "./agreement-email.mjs";

async function sendNotice(env, key, fields) {
  if (!env.RESEND_API_KEY) throw new Error("Resend API key missing");
  const result = await resend(env, "/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(fields)
  });
  if (typeof result.id !== "string" || !result.id) throw new Error("Resend did not confirm sending");
  return result.id;
}

function withinRetryWindow(date) {
  return Date.now() - Date.parse(date) < 23 * 60 * 60 * 1000;
}

export async function queueRightsRequest(env, id, project, pdf, transition) {
  const recipient = emailAddress(env.OWNER_EMAIL);
  const sender = env.RESEND_PROJECT_FROM?.trim();
  const domain = replyDomain(env);
  if (!recipient || !sender || !domain || !env.RESEND_API_KEY) throw new Error("Resend setup unavailable");
  const db = env.ORDERS;
  const token = crypto.randomUUID().replaceAll("-", "");
  const queue = db.prepare(`
      INSERT INTO custom_order_rights_email (source_id, revision, token, sender, recipient, reply_to, pdf, created_at)
      SELECT source_id, revision, ?, ?, ?, ?, ?, ? FROM custom_order_project_closeout AS project
      WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND started_at IS NOT NULL AND work_summary IS NOT NULL
        AND (rights_status IS NULL OR rights_status = 'not-required') AND rights_pdf IS NULL AND completed_at IS NULL
        ${transition ? "AND changes() = 1" : ""}
        AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = project.source AND source_id = project.source_id)
      ON CONFLICT(source_id, revision) DO NOTHING
    `).bind(token, sender, recipient, `rights-${token}@${domain}`, await pdf.arrayBuffer(),
      new Date().toISOString(), id, project.revision);
  if (transition) {
    const [changed, queued] = await db.batch([transition, queue]);
    return changed.meta.changes === 1 && queued.meta.changes === 1;
  }
  return (await queue.run()).meta.changes === 1;
}

export async function sendRightsRequest(env, id, project) {
  const recipient = emailAddress(env.OWNER_EMAIL);
  const db = env.ORDERS;
  const mail = await db.prepare(`
    SELECT mail.sender, mail.recipient, mail.reply_to, mail.pdf, mail.created_at, mail.resend_id
    FROM custom_order_rights_email AS mail
    JOIN custom_order_project_closeout AS project ON project.source = 'tally-live' AND project.source_id = mail.source_id
      AND project.revision = mail.revision
    WHERE mail.source_id = ? AND mail.revision = ? AND project.started_at IS NOT NULL AND project.work_summary IS NOT NULL
      AND project.completed_at IS NULL AND project.rights_pdf IS NULL
      AND project.revision = (SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source = project.source AND source_id = project.source_id)
  `).bind(id, project.revision).first();
  if (!mail || mail.recipient !== recipient) throw new Error("Copyright email is unavailable");
  if (mail.resend_id) return;
  if (!withinRetryWindow(mail.created_at)) throw new Error("Check the send result in Resend before retrying");
  const po = project.purchase_order;
  const resendId = await sendNotice(env, `rights/${po}/${project.revision}`, {
    from: mail.sender, to: [mail.recipient], reply_to: [mail.reply_to],
    subject: `[PO ${po}] Section 4: Copyright transfer [Sandbox]`,
    text: `This is a sandbox project. For purchase order ${po}, please sign the attached copyright assignment and reply to this email with one signed PDF.\n\nScruffy Butt Digital Designs`,
    attachments: [{ filename: `${po}-copyright-assignment.pdf`, content: encodePdf(new Uint8Array(mail.pdf)) }]
  });
  await db.prepare("UPDATE custom_order_rights_email SET resend_id = ? WHERE source_id = ? AND revision = ?")
    .bind(resendId, id, project.revision).run();
}

export async function fileRightsReply(env, data) {
  const domain = replyDomain(env);
  const tokens = [...new Set(data.to.map(emailAddress))].flatMap(address => {
    const [name, host] = address.split("@");
    const token = host === domain ? /^rights-([a-f0-9]{32})$/.exec(name)?.[1] : undefined;
    return token ? [token] : [];
  });
  if (tokens.length !== 1) return false;
  const db = env.ORDERS;
  const mail = await db.prepare(`
    SELECT rights.source_id, rights.revision, rights.recipient, orders.purchase_order,
           project.started_at, project.work_summary, project.rights_status, project.completed_at,
           project.rights_pdf IS NOT NULL AS already_filed,
           (SELECT MAX(revision) FROM custom_order_lead_decisions AS approval
            WHERE approval.source = 'tally-live' AND approval.source_id = rights.source_id) AS current_revision
    FROM custom_order_rights_email AS rights
    JOIN custom_order_purchase_orders AS orders ON orders.source = 'tally-live' AND orders.source_id = rights.source_id
    JOIN custom_order_project_closeout AS project ON project.source = 'tally-live' AND project.source_id = rights.source_id
      AND project.revision = rights.revision
    WHERE rights.token = ?
  `).bind(tokens[0]).first();
  if (!mail) return true;
  if (await db.prepare("SELECT 1 FROM custom_order_rights_replies WHERE email_id = ?").bind(data.email_id).first()) return true;
  let pdf;
  if (mail.recipient === emailAddress(env.OWNER_EMAIL) && mail.recipient === emailAddress(data.from) &&
      mail.current_revision === mail.revision && mail.started_at && mail.work_summary && mail.rights_status !== "verified" && !mail.completed_at && !mail.already_filed) {
    pdf = await getReturnedPdf(env, data.email_id, mail);
  }
  if (!pdf) {
    await db.prepare(`
      INSERT INTO custom_order_rights_replies (email_id, source_id, revision, outcome)
      VALUES (?, ?, ?, 'needs-review') ON CONFLICT(email_id) DO NOTHING
    `).bind(data.email_id, mail.source_id, mail.revision).run();
    return true;
  }
  await db.batch([
    db.prepare(`
      UPDATE custom_order_project_closeout AS project SET rights_pdf = ?, rights_status = NULL
      WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND started_at IS NOT NULL AND work_summary IS NOT NULL
        AND completed_at IS NULL AND (rights_status IS NULL OR rights_status = 'not-required') AND rights_pdf IS NULL
        AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions
          WHERE source = project.source AND source_id = project.source_id)
        AND NOT EXISTS (SELECT 1 FROM custom_order_rights_replies WHERE email_id = ?)
    `).bind(pdf.buffer, mail.source_id, mail.revision, data.email_id),
    db.prepare(`
      INSERT INTO custom_order_rights_replies (email_id, source_id, revision, outcome)
      VALUES (?, ?, ?, CASE WHEN changes() = 1 THEN 'filed' ELSE 'needs-review' END)
      ON CONFLICT(email_id) DO NOTHING
    `).bind(data.email_id, mail.source_id, mail.revision)
  ]);
  return true;
}

export async function sendCompletionNotice(env, id, revision) {
  const db = env.ORDERS;
  const project = await db.prepare(`
    SELECT project.completed_at, orders.purchase_order, mail.resend_id
    FROM custom_order_project_closeout AS project
    JOIN custom_order_purchase_orders AS orders USING (source, source_id)
    LEFT JOIN custom_order_completion_mail AS mail ON mail.source_id = project.source_id AND mail.revision = project.revision
    WHERE project.source = 'tally-live' AND project.source_id = ? AND project.revision = ?
  `).bind(id, revision).first();
  if (!project?.completed_at || project.resend_id) return;
  if (!withinRetryWindow(project.completed_at)) throw new Error("Check the send result in Resend before retrying");
  const recipient = emailAddress(env.OWNER_EMAIL);
  const sender = env.RESEND_PROJECT_FROM?.trim();
  if (!recipient || !sender) throw new Error("Resend sender or owner unavailable");
  const po = project.purchase_order;
  const resendId = await sendNotice(env, `complete/${po}/${revision}`, {
    from: sender, to: [recipient], reply_to: [recipient],
    subject: `[PO ${po}] Your project is complete [Sandbox]`,
    text: `Sandbox purchase order ${po} was completed on ${project.completed_at.slice(0, 10)}. The final balance is $0.00. The completion record is available in your private Custom Orders workspace. Reply to this email with questions.\n\nScruffy Butt Digital Designs`
  });
  await db.prepare(`
    INSERT INTO custom_order_completion_mail (source_id, revision, resend_id) VALUES (?, ?, ?)
    ON CONFLICT(source_id, revision) DO NOTHING
  `).bind(id, revision, resendId).run();
}
