const { sendMail } = require('./mailer');

const enviarCorreoNovedadRegistrada = async ({
  emailAdmin,
  nombreAdmin,
  nombreInspector,
  tipoNovedad,
  nombreTrabajador,
}) => {
  try {
    const html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 32px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 8px 0 0;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 32px;">
    <h2 style="color: #1e293b; margin-top: 0;">Nueva novedad registrada</h2>
    <p style="color: #64748b;">Hola, ${nombreAdmin}</p>
    <p style="color: #64748b;">El inspector ${nombreInspector} registró una novedad de tipo ${tipoNovedad} para el trabajador ${nombreTrabajador}.</p>
    <p style="color: #64748b;">Ingresa a CheckInOut para revisarla y aprobarla o rechazarla.</p>
  </div>
</div>
`.trim();
    await sendMail({
      to: emailAdmin,
      subject: 'Nueva novedad registrada — CheckInOut',
      html,
    });
  } catch (err) {
    console.error(err);
  }
};

const enviarCorreoNovedadResuelta = async ({
  emailInspector,
  nombreInspector,
  tipoNovedad,
  estado,
  observacion,
}) => {
  try {
    let html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 32px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 8px 0 0;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 32px;">
    <h2 style="color: #1e293b; margin-top: 0;">Novedad resuelta</h2>
    <p style="color: #64748b;">Hola, ${nombreInspector}</p>
    <p style="color: #64748b;">Tu novedad de tipo ${tipoNovedad} fue ${estado}.</p>
`;
    if (observacion) {
      html += `<p style="color: #64748b;">Observación: ${observacion}</p>\n`;
    }
    html += `<p style="color: #64748b;">Ingresa a CheckInOut para más detalles.</p>
  </div>
</div>`;
    await sendMail({
      to: emailInspector,
      subject: `Tu novedad fue ${estado} — CheckInOut`,
      html: html.trim(),
    });
  } catch (err) {
    console.error(err);
  }
};

const enviarCorreoDocumentoProximoVencer = async ({
  emailAdmin,
  nombreAdmin,
  tipoDocumento,
  nombreTrabajador,
  diasRestantes,
}) => {
  try {
    const html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 32px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 8px 0 0;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 32px;">
    <h2 style="color: #1e293b; margin-top: 0;">Documento próximo a vencer</h2>
    <p style="color: #64748b;">Hola, ${nombreAdmin}</p>
    <p style="color: #64748b;">El documento ${tipoDocumento} del trabajador ${nombreTrabajador} vence en ${diasRestantes} días.</p>
    <p style="color: #64748b;">Ingresa a CheckInOut para renovarlo.</p>
  </div>
</div>
`.trim();
    await sendMail({
      to: emailAdmin,
      subject: 'Documento próximo a vencer — CheckInOut',
      html,
    });
  } catch (err) {
    console.error(err);
  }
};

const enviarCorreoDocumentoVencido = async ({
  emailAdmin,
  nombreAdmin,
  tipoDocumento,
  nombreTrabajador,
}) => {
  try {
    const html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 32px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 8px 0 0;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 32px;">
    <h2 style="color: #1e293b; margin-top: 0;">Documento vencido</h2>
    <p style="color: #64748b;">Hola, ${nombreAdmin}</p>
    <p style="color: #64748b;">El documento ${tipoDocumento} del trabajador ${nombreTrabajador} está vencido.</p>
    <p style="color: #64748b;">Ingresa a CheckInOut para tomar acción.</p>
  </div>
</div>
`.trim();
    await sendMail({
      to: emailAdmin,
      subject: 'Documento vencido — CheckInOut',
      html,
    });
  } catch (err) {
    console.error(err);
  }
};

const enviarCorreoJornada = async ({
  emailAdmin,
  nombreAdmin,
  nombreInspector,
  nombreObra,
  tipo,
}) => {
  try {
    const verbo = tipo === 'abierta' ? 'abrió' : 'cerró';
    const html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 32px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 8px 0 0;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 32px;">
    <h2 style="color: #1e293b; margin-top: 0;">Actualización de jornada</h2>
    <p style="color: #64748b;">Hola, ${nombreAdmin}</p>
    <p style="color: #64748b;">El inspector ${nombreInspector} ${verbo} la jornada en la obra ${nombreObra}.</p>
  </div>
</div>
`.trim();
    await sendMail({
      to: emailAdmin,
      subject: `Jornada ${tipo} — CheckInOut`,
      html,
    });
  } catch (err) {
    console.error(err);
  }
};

const enviarCorreoCambioContrasena = async ({ email, nombre }) => {
  try {
    const html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 32px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 8px 0 0;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 32px;">
    <h2 style="color: #1e293b; margin-top: 0;">Cambio de contraseña</h2>
    <p style="color: #64748b;">Hola, ${nombre}</p>
    <p style="color: #64748b;">Tu contraseña fue cambiada exitosamente.</p>
    <p style="color: #64748b;">Si no fuiste tú, contacta al administrador inmediatamente.</p>
  </div>
</div>
`.trim();
    await sendMail({
      to: email,
      subject: 'Cambio de contraseña — CheckInOut',
      html,
    });
  } catch (err) {
    console.error(err);
  }
};

const ETIQUETA_ROL = {
  administrador: 'Administrador',
  inspector_sst: 'Inspector SST',
  encargado: 'Encargado'
};

const enviarCorreoBienvenida = async ({
  email,
  nombre,
  apellido = '',
  empresaNombre = '',
  rol = '',
  passwordTemporal,
  loginUrl
}, options = {}) => {
  try {
    const nombreCompleto = `${nombre || ''} ${apellido || ''}`.trim() || 'Usuario';
    const rolLabel = ETIQUETA_ROL[rol] || rol || 'Usuario del sistema';
    const frontendBase = String(
      loginUrl || process.env.FRONTEND_URL || 'http://localhost:5173'
    ).replace(/\/+$/, '');
    const enlaceLogin = frontendBase.endsWith('/login') ? frontendBase : `${frontendBase}/login`;
    const lineaEmpresaHtml = empresaNombre
      ? `<p style="margin: 0 0 6px; color: #334155;"><strong>Empresa:</strong> ${empresaNombre}</p>`
      : '';
    const lineaEmpresaTxt = empresaNombre ? `Empresa: ${empresaNombre}\n` : '';

    const html = `
<div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background: #ffffff;">
  <div style="background: linear-gradient(135deg, #0f1f4d, #2563eb); padding: 28px 32px; text-align: center;">
    <h1 style="color: #ffffff; margin: 0; font-size: 24px;">CheckInOut</h1>
    <p style="color: #bfdbfe; margin: 6px 0 0; font-size: 13px;">Control de Asistencia y Personal</p>
  </div>
  <div style="padding: 28px 32px; color: #334155; font-size: 14px; line-height: 1.6;">
    <h2 style="color: #0f172a; margin: 0 0 12px; font-size: 18px;">¡Bienvenido(a), ${nombreCompleto}!</h2>
    <p style="margin: 0 0 16px;">Tu cuenta con acceso a <strong>CheckInOut</strong> ha sido habilitada. Estos son tus datos de ingreso:</p>
    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 0 0 20px;">
      ${lineaEmpresaHtml}
      <p style="margin: 0 0 6px; color: #334155;"><strong>Rol asignado:</strong> ${rolLabel}</p>
      <p style="margin: 0 0 6px; color: #334155;"><strong>Correo de ingreso:</strong> ${email}</p>
      <p style="margin: 10px 0 4px; color: #334155;"><strong>Clave temporal:</strong></p>
      <div style="font-family: 'Courier New', monospace; font-size: 18px; font-weight: bold; letter-spacing: 1px; color: #0f1f4d; background: #e0ecff; border: 1px dashed #2563eb; border-radius: 6px; padding: 10px 14px; text-align: center;">
        ${passwordTemporal}
      </div>
    </div>
    <div style="text-align: center; margin: 24px 0;">
      <a href="${enlaceLogin}" style="display: inline-block; background: #1e3a6e; color: #ffffff; text-decoration: none; font-weight: bold; padding: 12px 26px; border-radius: 8px;">
        Ingresar a CheckInOut
      </a>
    </div>
    <p style="margin: 0; font-size: 12px; color: #64748b;">
      Por seguridad, te recomendamos cambiar esta clave temporal apenas inicies sesión desde <strong>Perfil → Cambiar contraseña</strong>.
    </p>
  </div>
</div>
`.trim();

    const text = [
      `Hola ${nombreCompleto},`,
      '',
      'Tu cuenta con acceso a CheckInOut ha sido habilitada.',
      '',
      `${lineaEmpresaTxt}Rol asignado: ${rolLabel}`,
      `Correo de ingreso: ${email}`,
      `Clave temporal: ${passwordTemporal}`,
      `Enlace de ingreso: ${enlaceLogin}`,
      '',
      'Por seguridad, cambia esta clave temporal apenas inicies sesión desde Perfil -> Cambiar contraseña.'
    ].join('\n');

    return await sendMail(
      {
        to: email,
        subject: 'Bienvenido a CheckInOut — Tus credenciales de acceso',
        html,
        text
      },
      options
    );
  } catch (err) {
    console.error('Error en enviarCorreoBienvenida:', err.message);
    return {
      enviado: false,
      proveedor: 'ninguno',
      error: err?.message || 'Error inesperado al enviar correo de bienvenida.'
    };
  }
};

module.exports = {
  enviarCorreoNovedadRegistrada,
  enviarCorreoNovedadResuelta,
  enviarCorreoDocumentoProximoVencer,
  enviarCorreoDocumentoVencido,
  enviarCorreoJornada,
  enviarCorreoCambioContrasena,
  enviarCorreoBienvenida,
};
