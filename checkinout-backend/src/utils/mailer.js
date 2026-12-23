const nodemailer = require('nodemailer');

const DEFAULT_FROM = 'CheckInOut <onboarding@resend.dev>';

function resolverRemitente(env = process.env) {
  return (
    String(env.EMAIL_FROM || env.MAIL_FROM || '').trim() ||
    String(env.SMTP_USER || env.EMAIL_USER || env.MAIL_USER || '').trim() ||
    DEFAULT_FROM
  );
}

function parseSenderBrevo(fromStr) {
  const match = String(fromStr || '').match(/^(.*)<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].trim().replace(/^"|"$/g, '') || 'CheckInOut',
      email: match[2].trim()
    };
  }
  return {
    name: 'CheckInOut',
    email: String(fromStr || '').trim() || 'checkinout.noreply@gmail.com'
  };
}

function resolverConfigSMTP(env = process.env) {
  const user = String(env.SMTP_USER || env.EMAIL_USER || env.MAIL_USER || '').trim();
  const pass = String(env.SMTP_PASS || env.EMAIL_PASS || env.MAIL_PASS || '').trim();
  let host = String(env.SMTP_HOST || '').trim();
  if (!host && user.toLowerCase().endsWith('@gmail.com') && pass) {
    host = 'smtp.gmail.com';
  }
  if (!host || !user || !pass) return null;

  const port = Number(env.SMTP_PORT || 587);
  const secure =
    env.SMTP_SECURE !== undefined
      ? String(env.SMTP_SECURE).toLowerCase() === 'true'
      : port === 465;

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000
  };
}

function htmlATextoPlano(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function enviarViaResend({ to, subject, html, text, from, apiKey, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        text
      }),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const msg =
        data?.message ||
        data?.error?.message ||
        data?.name ||
        `Error HTTP ${response.status} al enviar correo con Resend`;
      return { enviado: false, proveedor: 'resend', error: String(msg) };
    }

    return {
      enviado: true,
      proveedor: 'resend',
      id: data?.id || null,
      error: null
    };
  } catch (err) {
    const msg =
      err?.name === 'AbortError'
        ? 'Tiempo de espera agotado al conectar con Resend.'
        : err?.message || 'Error de red al enviar correo con Resend.';
    return { enviado: false, proveedor: 'resend', error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function enviarViaBrevo({ to, subject, html, text, from, apiKey, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        sender: parseSenderBrevo(from),
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text
      }),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const msg =
        data?.message ||
        data?.code ||
        `Error HTTP ${response.status} al enviar correo con Brevo`;
      return { enviado: false, proveedor: 'brevo', error: String(msg) };
    }

    return {
      enviado: true,
      proveedor: 'brevo',
      id: data?.messageId || null,
      error: null
    };
  } catch (err) {
    const msg =
      err?.name === 'AbortError'
        ? 'Tiempo de espera agotado al conectar con Brevo.'
        : err?.message || 'Error de red al enviar correo con Brevo.';
    return { enviado: false, proveedor: 'brevo', error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function enviarViaSMTP({ to, subject, html, text, from, smtpConfig, createTransport = nodemailer.createTransport }) {
  try {
    const transporter = createTransport(smtpConfig);
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      html,
      text
    });
    return {
      enviado: true,
      proveedor: 'smtp',
      id: info?.messageId || null,
      error: null
    };
  } catch (err) {
    return {
      enviado: false,
      proveedor: 'smtp',
      error: err?.message || 'Error al enviar correo vía SMTP.'
    };
  }
}

async function sendMail({ to, subject, html, text }, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const createTransport = options.createTransport || nodemailer.createTransport;

  if (!to || !String(to).trim()) {
    return {
      enviado: false,
      proveedor: 'ninguno',
      error: 'Destinatario de correo vacío.'
    };
  }

  const from = resolverRemitente(env);
  const textFinal = text || htmlATextoPlano(html);
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const brevoKey = String(env.BREVO_API_KEY || '').trim();
  const smtpConfig = resolverConfigSMTP(env);

  // Prioridad 1: Resend HTTPS (puerto 443, nunca bloqueado en Railway)
  if (resendKey) {
    const res = await enviarViaResend({
      to: String(to).trim(),
      subject,
      html,
      text: textFinal,
      from,
      apiKey: resendKey,
      fetchImpl
    });
    if (!res.enviado) {
      console.warn(`⚠️ [Mailer/Resend] No se pudo enviar correo a ${to}: ${res.error}`);
    }
    return res;
  }

  // Prioridad 2: Brevo HTTPS (si ya está configurado)
  if (brevoKey) {
    const res = await enviarViaBrevo({
      to: String(to).trim(),
      subject,
      html,
      text: textFinal,
      from,
      apiKey: brevoKey,
      fetchImpl
    });
    if (!res.enviado) {
      console.warn(`⚠️ [Mailer/Brevo] No se pudo enviar correo a ${to}: ${res.error}`);
    }
    return res;
  }

  // Prioridad 3: SMTP con Nodemailer y timeouts cortos
  if (smtpConfig) {
    const res = await enviarViaSMTP({
      to: String(to).trim(),
      subject,
      html,
      text: textFinal,
      from,
      smtpConfig,
      createTransport
    });
    if (!res.enviado) {
      console.warn(`⚠️ [Mailer/SMTP] No se pudo enviar correo a ${to}: ${res.error}`);
    }
    return res;
  }

  const msg =
    'Servicio de correo no configurado (define RESEND_API_KEY o variables SMTP_* en Railway).';
  console.warn(`⚠️ [Mailer] ${msg}`);
  return {
    enviado: false,
    proveedor: 'ninguno',
    error: msg
  };
}

module.exports = {
  sendMail,
  resolverRemitente,
  resolverConfigSMTP
};
