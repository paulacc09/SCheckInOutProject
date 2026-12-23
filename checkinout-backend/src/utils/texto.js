const CONECTORES_MINUSCULA = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'y',
  'e',
  'en',
  'a',
  'al',
  'con',
  'por',
  'para'
]);

const ACRONIMOS_MAYUSCULA = new Set([
  'SST',
  'SAS',
  'S.A.S.',
  'S.A.',
  'LTDA',
  'EPS',
  'ARL',
  'NIT',
  'PC',
  'TI',
  'ID'
]);

function normalizarTokenSimple(token, esPrimeraPalabra) {
  if (!token) return '';

  const upperFull = token.toLocaleUpperCase('es-CO');
  if (ACRONIMOS_MAYUSCULA.has(upperFull)) {
    return upperFull;
  }

  const matchWrap = token.match(/^([([{"'¿¡]*)(.+?)([)\]}"',;:!?]*)$/);
  if (matchWrap) {
    const [, prefix, core, suffix] = matchWrap;
    const coreUpper = core.toLocaleUpperCase('es-CO');
    if (ACRONIMOS_MAYUSCULA.has(coreUpper)) {
      return `${prefix}${coreUpper}${suffix}`;
    }

    if (core.endsWith('.')) {
      const sinPunto = core.slice(0, -1);
      const sinPuntoUpper = sinPunto.toLocaleUpperCase('es-CO');
      if (sinPunto && ACRONIMOS_MAYUSCULA.has(sinPuntoUpper)) {
        return `${prefix}${sinPuntoUpper}.${suffix}`;
      }
    }

    const coreLower = core.toLocaleLowerCase('es-CO');
    if (!esPrimeraPalabra && !prefix && CONECTORES_MINUSCULA.has(coreLower)) {
      return `${coreLower}${suffix}`;
    }

    const primera = coreLower.charAt(0).toLocaleUpperCase('es-CO');
    return `${prefix}${primera}${coreLower.slice(1)}${suffix}`;
  }

  const lower = token.toLocaleLowerCase('es-CO');
  if (!esPrimeraPalabra && CONECTORES_MINUSCULA.has(lower)) {
    return lower;
  }
  return lower.charAt(0).toLocaleUpperCase('es-CO') + lower.slice(1);
}

function normalizarPalabra(palabra, esPrimeraPalabra) {
  if (!palabra.includes('-')) {
    return normalizarTokenSimple(palabra, esPrimeraPalabra);
  }
  return palabra
    .split('-')
    .map((parte, idx) => normalizarTokenSimple(parte, esPrimeraPalabra || idx > 0))
    .join('-');
}

function normalizarTitleCase(valor) {
  if (valor === null || valor === undefined) return valor;
  const limpio = String(valor).trim().replace(/\s+/g, ' ');
  if (!limpio) return '';
  return limpio
    .split(' ')
    .map((palabra, idx) => normalizarPalabra(palabra, idx === 0))
    .join(' ');
}

function normalizarOracion(valor) {
  if (valor === null || valor === undefined) return valor;
  const limpio = String(valor).trim().replace(/\s+/g, ' ');
  if (!limpio) return '';
  return limpio.replace(
    /(^|[.!?]\s+)([a-záéíóúñü])/gi,
    (_, prefijo, letra) => `${prefijo}${letra.toLocaleUpperCase('es-CO')}`
  );
}

function normalizarEmail(valor) {
  if (valor === null || valor === undefined) return valor;
  const limpio = String(valor).trim().toLowerCase();
  return limpio;
}

function normalizarCodigo(valor) {
  if (valor === null || valor === undefined) return valor;
  return String(valor).trim().toUpperCase();
}

module.exports = {
  CONECTORES_MINUSCULA,
  ACRONIMOS_MAYUSCULA,
  normalizarTitleCase,
  normalizarOracion,
  normalizarEmail,
  normalizarCodigo
};
