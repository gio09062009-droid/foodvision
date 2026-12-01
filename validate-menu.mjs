#!/usr/bin/env node
/**
 * FoodVision menu validator v3.0.0
 *
 * Valida la estructura y coherencia declarada de menu.json.
 * IMPORTANTE: no abre archivos GLB, no verifica hashes contra archivos reales,
 * no consulta licencias en Internet y no garantiza compatibilidad AR del móvil.
 * Para marcar un modelo como "validated", una persona debe haber realizado
 * las inspecciones indicadas y registrar resultados reales en el JSON.
 *
 * Uso:
 *   node foodvision-validate-menu-v3.mjs [ruta/a/menu.json]
 *
 * Requisitos: Node.js 18+ (sin dependencias externas).
 * Códigos: 0 = sin errores; 1 = JSON inválido/inconsistente; 2 = no se pudo leer.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const inputPath = process.argv[2] ?? 'menu.json';
const file = resolve(inputPath);
const errors = [];
const warnings = [];
const notes = [];
const err = (path, message) => errors.push(`${path}: ${message}`);
const warn = (path, message) => warnings.push(`${path}: ${message}`);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPosInt = (v) => Number.isSafeInteger(v) && v > 0;
const isHttps = (v) => isStr(v) && /^https:\/\/[^\s]+$/i.test(v);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const today = new Date().toISOString().slice(0, 10);

let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`No se pudo leer o interpretar ${file}: ${e.message}`);
  process.exit(2);
}
if (!isObj(data)) {
  console.error('ERROR: el documento raíz debe ser un objeto JSON.');
  process.exit(1);
}

function realDate(value) {
  if (!isStr(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function uniqueDuplicates(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    const key = String(value).trim().toLocaleLowerCase('en');
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return [...duplicates];
}
function checkStringList(path, value, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    err(path, allowEmpty ? 'debe ser una lista (puede estar vacía)' : 'debe ser una lista no vacía');
    return;
  }
  if (!value.every(isStr)) err(path, 'todos los elementos deben ser textos no vacíos');
  const duplicates = uniqueDuplicates(value.filter(isStr));
  if (duplicates.length) err(path, `elementos repetidos: ${duplicates.join(', ')}`);
}
function checkBounds(path, bounds) {
  if (!isObj(bounds) || !Array.isArray(bounds.min) || !Array.isArray(bounds.max) || !Array.isArray(bounds.sizeM)) {
    err(path, 'requiere min, max y sizeM como vectores [x, y, z] en metros');
    return null;
  }
  const vectors = [bounds.min, bounds.max, bounds.sizeM];
  if (!vectors.every(v => v.length === 3 && v.every(isNum))) {
    err(path, 'cada vector debe contener exactamente tres números finitos');
    return null;
  }
  for (let i = 0; i < 3; i++) {
    if (bounds.max[i] < bounds.min[i]) err(path, `max[${i}] no puede ser menor que min[${i}]`);
    const calculated = bounds.max[i] - bounds.min[i];
    if (Math.abs(calculated - bounds.sizeM[i]) > 0.001) {
      err(path, `sizeM[${i}] no coincide con max-min (diferencia > 1 mm)`);
    }
    if (bounds.sizeM[i] <= 0) err(path, `sizeM[${i}] debe ser mayor que cero`);
  }
  return bounds.sizeM;
}
function widthCm(sizeM) {
  return Math.max(sizeM[0], sizeM[2]) * 100;
}
function checkSource(path, source) {
  if (!isObj(source)) {
    err(path, 'obligatorio para estados source_verified y validated');
    return;
  }
  for (const key of ['pack', 'author', 'originalFile', 'license']) {
    if (!isStr(source[key])) err(`${path}.${key}`, 'obligatorio');
  }
  for (const key of ['originUrl', 'licenseUrl']) {
    if (!isHttps(source[key])) err(`${path}.${key}`, 'debe ser una URL HTTPS válida');
  }
  if (source.authorUrl !== undefined && !isHttps(source.authorUrl)) err(`${path}.authorUrl`, 'debe ser una URL HTTPS');
  if (source.repositoryUrl !== undefined && !isHttps(source.repositoryUrl)) err(`${path}.repositoryUrl`, 'debe ser una URL HTTPS');
  if (source.repositoryCommit !== undefined && !/^[a-f0-9]{7,40}$/i.test(source.repositoryCommit)) {
    err(`${path}.repositoryCommit`, 'debe ser un hash de commit hexadecimal de 7 a 40 caracteres');
  }
  if (!realDate(source.verifiedOn) || source.verifiedOn > today) err(`${path}.verifiedOn`, 'debe ser una fecha real no futura (AAAA-MM-DD)');
  checkStringList(`${path}.evidence`, source.evidence);
  if (!isObj(source.fileHashes) || Object.keys(source.fileHashes).length === 0) {
    err(`${path}.fileHashes`, 'debe contener los hashes SHA-256 de los archivos fuente');
  } else {
    for (const [name, hash] of Object.entries(source.fileHashes)) {
      if (!isStr(name) || !SHA256.test(hash)) err(`${path}.fileHashes.${name}`, 'debe ser un SHA-256 hexadecimal de 64 caracteres');
    }
  }
}
function checkAttribution(path, attribution, license) {
  if (!isObj(attribution) || typeof attribution.required !== 'boolean') {
    err(path, 'requiere required como booleano');
    return;
  }
  if (license !== 'CC0-1.0' && attribution.required !== true) {
    err(`${path}.required`, `la licencia declarada (${license}) no es CC0-1.0: la atribución debe ser obligatoria o la licencia debe revisarse`);
  }
  if (attribution.required) {
    if (!isStr(attribution.text)) err(`${path}.text`, 'obligatorio si se requiere atribución');
    if (!isHttps(attribution.sourceUrl)) err(`${path}.sourceUrl`, 'debe ser HTTPS si se requiere atribución');
    if (!isHttps(attribution.licenseUrl)) err(`${path}.licenseUrl`, 'debe ser HTTPS si se requiere atribución');
  }
}

// Metadata and global rules.
if (data.schemaVersion !== 2) err('schemaVersion', `se esperaba 2; recibido ${data.schemaVersion}`);
const meta = isObj(data.meta) ? data.meta : (err('meta', 'falta un objeto meta'), {});
const nature = meta.dataNature;
if (!isObj(nature) || typeof nature.isDemo !== 'boolean' || !isStr(nature.disclaimer)) {
  err('meta.dataNature', 'requiere isDemo (booleano) y disclaimer (texto)');
}
const isDemo = nature?.isDemo === true;
if (isDemo) {
  if (!isStr(nature.priceNotice)) warn('meta.dataNature.priceNotice', 'conviene aclarar que los precios son ficticios');
  if (!isStr(nature.allergenNotice)) warn('meta.dataNature.allergenNotice', 'conviene aclarar que ingredientes y alérgenos son demostrativos');
}
const ratingRange = meta.reviewRatingRange;
const minRating = Array.isArray(ratingRange) ? ratingRange[0] : NaN;
const maxRating = Array.isArray(ratingRange) ? ratingRange[1] : NaN;
if (!(Number.isInteger(minRating) && Number.isInteger(maxRating) && minRating >= 1 && minRating < maxRating)) {
  err('meta.reviewRatingRange', 'debe ser [mínimo, máximo] con enteros y 1 ≤ mínimo < máximo');
}
const budget = isObj(meta.modelBudget) ? meta.modelBudget : (err('meta.modelBudget', 'falta el presupuesto de modelos'), {});
for (const key of ['maxGlbBytes', 'maxTriangles', 'maxTextureSizePx', 'maxMaterials']) {
  if (!isPosInt(budget[key])) err(`meta.modelBudget.${key}`, 'debe ser un entero positivo');
}
const scale = isObj(meta.scaleCheck) ? meta.scaleCheck : (err('meta.scaleCheck', 'falta la política de escala'), {});
if (!(isNum(scale.tolerancePct) && scale.tolerancePct > 0 && scale.tolerancePct <= 50)) {
  err('meta.scaleCheck.tolerancePct', 'debe ser un número entre 0 (excl.) y 50');
}
const widthRange = scale.plausibleRealWidthCm;
const minWidth = Array.isArray(widthRange) ? widthRange[0] : NaN;
const maxWidth = Array.isArray(widthRange) ? widthRange[1] : NaN;
if (!(isNum(minWidth) && isNum(maxWidth) && minWidth > 0 && minWidth < maxWidth)) {
  err('meta.scaleCheck.plausibleRealWidthCm', 'debe ser [mínimo, máximo] en cm');
}
const validStatuses = ['pending', 'source_verified', 'validated'];
const statusLegend = isObj(meta.statusLegend) ? meta.statusLegend : {};
for (const status of validStatuses) if (!isStr(statusLegend[status])) err(`meta.statusLegend.${status}`, 'falta una explicación del estado');

// Restaurant and currency.
const restaurant = isObj(data.restaurant) ? data.restaurant : (err('restaurant', 'falta el objeto restaurant'), {});
if (!isStr(restaurant.name)) err('restaurant.name', 'obligatorio');
if (!/^[A-Z]{3}$/.test(restaurant.currency ?? '')) err('restaurant.currency', 'debe ser un código de moneda de tres letras mayúsculas');
if (!isStr(restaurant.locale)) err('restaurant.locale', 'obligatorio, por ejemplo es-PY');
let moneyFormatter = null;
let fractionDigits = 0;
try {
  const locale = Intl.getCanonicalLocales(restaurant.locale)[0];
  moneyFormatter = new Intl.NumberFormat(locale, { style: 'currency', currency: restaurant.currency });
  fractionDigits = moneyFormatter.resolvedOptions().maximumFractionDigits;
} catch (e) {
  err('restaurant.locale/currency', `no se pudo configurar Intl.NumberFormat: ${e.message}`);
}

// Categories.
const categoryIds = new Set();
const categoryOrders = [];
if (!Array.isArray(data.categories) || data.categories.length === 0) {
  err('categories', 'debe contener al menos una categoría');
} else {
  data.categories.forEach((category, index) => {
    const path = `categories[${index}]`;
    if (!isObj(category)) return err(path, 'debe ser un objeto');
    if (!isStr(category.id) || !SLUG.test(category.id)) err(`${path}.id`, 'debe ser un slug en minúsculas');
    else if (categoryIds.has(category.id)) err(`${path}.id`, `ID duplicado: ${category.id}`);
    else categoryIds.add(category.id);
    if (!isStr(category.name)) err(`${path}.name`, 'obligatorio');
    if (!Number.isSafeInteger(category.order)) err(`${path}.order`, 'debe ser un entero seguro');
    else categoryOrders.push(category.order);
  });
  if (uniqueDuplicates(categoryOrders).length) err('categories.order', 'hay órdenes duplicados');
}

function checkModel(path, model) {
  if (!isObj(model)) return err(path, 'falta el objeto media.model');
  const status = model.status;
  if (!validStatuses.includes(status)) err(`${path}.status`, `debe ser ${validStatuses.join(', ')}`);
  if (!isStr(model.src) || !/^assets\/models\/[a-z0-9-]+\.glb$/.test(model.src)) {
    err(`${path}.src`, 'debe seguir assets/models/<nombre>.glb');
  }
  if (!isStr(model.alt)) err(`${path}.alt`, 'texto alternativo obligatorio');
  const widthOk = isNum(model.realWidthCm) && model.realWidthCm >= minWidth && model.realWidthCm <= maxWidth;
  if (!widthOk) err(`${path}.realWidthCm`, `debe estar entre ${minWidth} y ${maxWidth} cm`);
  if (model.targetWidthStatus !== 'provisional' && model.targetWidthStatus !== 'confirmed') {
    err(`${path}.targetWidthStatus`, 'debe ser provisional o confirmed');
  }
  if (model.targetWidthStatus === 'provisional' && !isStr(model.targetWidthNote)) {
    err(`${path}.targetWidthNote`, 'explica por qué la medida sigue siendo provisional');
  }

  // model-viewer AR configuration: this is configuration, not proof that AR works.
  const ar = model.ar;
  if (!isObj(ar) || !isStr(ar.intent) || !isObj(ar.modelViewer)) {
    err(`${path}.ar`, 'requiere intent y modelViewer');
  } else {
    const mv = ar.modelViewer;
    const modes = isStr(mv['ar-modes']) ? mv['ar-modes'].trim().split(/\s+/) : [];
    const allowedModes = ['webxr', 'scene-viewer', 'quick-look'];
    if (!modes.length || !modes.every(mode => allowedModes.includes(mode))) {
      err(`${path}.ar.modelViewer.ar-modes`, `usa uno o más de: ${allowedModes.join(', ')}`);
    }
    if (uniqueDuplicates(modes).length) err(`${path}.ar.modelViewer.ar-modes`, 'no repitas modos AR');
    if (!['floor', 'wall'].includes(mv['ar-placement'])) err(`${path}.ar.modelViewer.ar-placement`, 'debe ser floor o wall');
    if (!['auto', 'fixed'].includes(mv['ar-scale'])) err(`${path}.ar.modelViewer.ar-scale`, 'debe ser auto o fixed');
    const extra = Object.keys(mv).filter(key => !['ar-modes', 'ar-placement', 'ar-scale'].includes(key));
    if (extra.length) warn(`${path}.ar.modelViewer`, `atributos adicionales no auditados: ${extra.join(', ')}`);
    if (ar.intent === 'tabletop' && mv['ar-placement'] !== 'floor') {
      err(`${path}.ar.modelViewer.ar-placement`, 'para tabletop debe usarse floor (superficie horizontal)');
    }
    if (ar.intent === 'tabletop' && mv['ar-scale'] !== 'fixed') {
      warn(`${path}.ar.modelViewer.ar-scale`, 'fixed evita el cambio de escala táctil, pero no corrige las dimensiones del GLB');
    }
  }

  const sourceRequired = status === 'source_verified' || status === 'validated';
  if (sourceRequired) {
    checkSource(`${path}.source`, model.source);
    checkAttribution(`${path}.attribution`, model.attribution, model.source?.license);
    const inspection = model.sourceInspection;
    if (!isObj(inspection)) {
      err(`${path}.sourceInspection`, 'obligatorio para fuente verificada');
    } else {
      if (!realDate(inspection.inspectedOn) || inspection.inspectedOn > today) err(`${path}.sourceInspection.inspectedOn`, 'fecha real no futura requerida');
      if (!isPosInt(inspection.triangles)) err(`${path}.sourceInspection.triangles`, 'debe ser un entero positivo');
      if (!isPosInt(inspection.materials)) err(`${path}.sourceInspection.materials`, 'debe ser un entero positivo');
      if (!Array.isArray(inspection.textureSizePx) || inspection.textureSizePx.length !== 2 || !inspection.textureSizePx.every(isPosInt)) {
        err(`${path}.sourceInspection.textureSizePx`, 'debe ser [ancho, alto] en píxeles, ambos enteros positivos');
      }
      for (const key of ['geometryBytes', 'textureBytes']) {
        if (inspection[key] !== undefined && !isPosInt(inspection[key])) err(`${path}.sourceInspection.${key}`, 'debe ser un entero positivo');
      }
      checkStringList(`${path}.sourceInspection.tools`, inspection.tools);
      const size = checkBounds(`${path}.sourceInspection.boundsM`, inspection.boundsM);
      if (size && widthOk) {
        const sourceWidth = widthCm(size);
        const factor = model.realWidthCm / sourceWidth;
        notes.push(`${path}: el origen mide ${sourceWidth.toFixed(1)} cm; objetivo provisional ${model.realWidthCm} cm; factor matemático de escala ≈ ${factor.toFixed(4)}. Aplicarlo y medir el GLB final antes de aprobarlo.`);
      }
    }
  } else {
    if (model.source !== null) err(`${path}.source`, 'debe ser null mientras el estado sea pending');
    if (model.attribution !== null) err(`${path}.attribution`, 'debe ser null mientras el estado sea pending');
    if (model.sourceInspection !== null) err(`${path}.sourceInspection`, 'debe ser null mientras el estado sea pending');
  }

  const validation = model.validation;
  if (!isObj(validation)) {
    err(`${path}.validation`, 'falta el objeto validation');
  } else if (status === 'validated') {
    if (!realDate(validation.checkedOn) || validation.checkedOn > today) err(`${path}.validation.checkedOn`, 'fecha real no futura requerida');
    if (!isStr(validation.tool)) err(`${path}.validation.tool`, 'indica la herramienta de inspección');
    checkStringList(`${path}.validation.evidence`, validation.evidence);
    const results = validation.results;
    if (!isObj(results)) {
      err(`${path}.validation.results`, 'obligatorio para status validated');
    } else {
      const limits = [
        ['glbBytes', budget.maxGlbBytes],
        ['triangles', budget.maxTriangles],
        ['maxTexturePx', budget.maxTextureSizePx],
        ['materials', budget.maxMaterials],
      ];
      for (const [key, limit] of limits) {
        if (!isPosInt(results[key])) err(`${path}.validation.results.${key}`, 'debe ser un entero positivo');
        else if (isPosInt(limit) && results[key] > limit) err(`${path}.validation.results.${key}`, `${results[key]} supera el límite ${limit}`);
      }
      if (results.noExternalResources !== true) err(`${path}.validation.results.noExternalResources`, 'debe ser true: GLB autocontenido');
      if (results.centeredOnOrigin !== true) err(`${path}.validation.results.centeredOnOrigin`, 'debe ser true');
      if (results.baseAtYZero !== true) err(`${path}.validation.results.baseAtYZero`, 'debe ser true');
      if (results.khronosValidatorErrors !== 0) err(`${path}.validation.results.khronosValidatorErrors`, 'debe ser exactamente 0');
      if (!SHA256.test(results.glbSha256 ?? '')) err(`${path}.validation.results.glbSha256`, 'registra el SHA-256 real del GLB final');
      const finalSize = checkBounds(`${path}.validation.results.boundsM`, results.boundsM);
      if (finalSize && widthOk && isNum(scale.tolerancePct)) {
        const actualWidth = widthCm(finalSize);
        const deviation = Math.abs(actualWidth - model.realWidthCm) / model.realWidthCm * 100;
        if (deviation > scale.tolerancePct) {
          err(`${path}.validation.results.boundsM`, `ancho ${actualWidth.toFixed(2)} cm; referencia ${model.realWidthCm} cm; desvío ${deviation.toFixed(1)}% > ${scale.tolerancePct}%`);
        }
      }
    }
  } else {
    if (validation.results !== null) warn(`${path}.validation.results`, 'solo debe contener resultados cuando status sea validated');
    if (validation.checkedOn !== null || validation.tool !== null) warn(`${path}.validation`, 'sin GLB aprobado, checkedOn y tool deberían permanecer null');
  }

  // Candidate packs are leads, not proof that the exact asset exists or is licensed.
  if (model.candidates !== undefined) {
    if (!Array.isArray(model.candidates)) err(`${path}.candidates`, 'debe ser una lista');
    else model.candidates.forEach((candidate, index) => {
      const cp = `${path}.candidates[${index}]`;
      if (!isObj(candidate)) return err(cp, 'debe ser un objeto');
      for (const key of ['pack', 'author', 'license', 'note']) if (!isStr(candidate[key])) err(`${cp}.${key}`, 'obligatorio');
      if (!isHttps(candidate.originUrl)) err(`${cp}.originUrl`, 'debe ser HTTPS');
      const licenseCheck = candidate.licenseCheck;
      if (!isObj(licenseCheck) || !['pack_page_checked', 'needs_check'].includes(licenseCheck.status)) {
        err(`${cp}.licenseCheck.status`, 'debe ser pack_page_checked o needs_check');
      } else if (licenseCheck.status === 'pack_page_checked') {
        if (!realDate(licenseCheck.checkedOn) || licenseCheck.checkedOn > today) err(`${cp}.licenseCheck.checkedOn`, 'fecha real no futura requerida');
        checkStringList(`${cp}.licenseCheck.evidence`, licenseCheck.evidence);
        if (candidate.license === 'no verificada') err(`${cp}.license`, 'la licencia no puede quedar como no verificada si el estado es pack_page_checked');
      } else {
        if (licenseCheck.checkedOn !== null) warn(`${cp}.licenseCheck.checkedOn`, 'con needs_check debería ser null');
        if (candidate.license !== 'no verificada') warn(`${cp}.license`, 'no presentes una licencia como confirmada cuando licenseCheck sea needs_check');
      }
    });
  }
  if (status === 'pending' && (!Array.isArray(model.candidates) || model.candidates.length === 0)) {
    warn(path, 'modelo pending sin candidatos registrados');
  }
}

// Dishes.
const rows = [];
const dishIds = new Set();
if (!Array.isArray(data.dishes) || data.dishes.length === 0) {
  err('dishes', 'debe haber al menos un plato');
} else {
  const usedCategories = new Set();
  data.dishes.forEach((dish, index) => {
    const path = `dishes[${index}]`;
    if (!isObj(dish)) return err(path, 'debe ser un objeto');
    if (!isStr(dish.id) || !SLUG.test(dish.id)) err(`${path}.id`, 'debe ser un slug válido');
    else if (dishIds.has(dish.id)) err(`${path}.id`, `ID duplicado: ${dish.id}`);
    else dishIds.add(dish.id);
    if (!categoryIds.has(dish.categoryId)) err(`${path}.categoryId`, `categoría inexistente: ${dish.categoryId}`);
    else usedCategories.add(dish.categoryId);
    if (!isStr(dish.name)) err(`${path}.name`, 'obligatorio');
    if (!isStr(dish.description)) err(`${path}.description`, 'obligatorio');
    if (!isPosInt(dish.price)) err(`${path}.price`, 'debe ser un entero positivo seguro (PYG no usa decimales)');
    else if (fractionDigits >= 0) {
      const scaleFactor = 10 ** fractionDigits;
      if (Math.abs(dish.price * scaleFactor - Math.round(dish.price * scaleFactor)) > 1e-8) {
        err(`${path}.price`, `tiene más decimales de los admitidos por ${restaurant.currency}`);
      }
    }
    checkStringList(`${path}.ingredients`, dish.ingredients);
    checkStringList(`${path}.allergens`, dish.allergens, { allowEmpty: true });
    if (dish.tags !== undefined) checkStringList(`${path}.tags`, dish.tags, { allowEmpty: true });

    let validRatings = [];
    if (!Array.isArray(dish.reviews)) err(`${path}.reviews`, 'debe ser una lista');
    else {
      if (dish.reviews.length === 0) warn(`${path}.reviews`, 'sin reseñas');
      dish.reviews.forEach((review, reviewIndex) => {
        const rp = `${path}.reviews[${reviewIndex}]`;
        if (!isObj(review)) return err(rp, 'debe ser un objeto');
        if (!isStr(review.author)) err(`${rp}.author`, 'obligatorio');
        if (!isStr(review.comment)) err(`${rp}.comment`, 'obligatorio');
        if (!(Number.isInteger(review.rating) && review.rating >= minRating && review.rating <= maxRating)) {
          err(`${rp}.rating`, `debe ser entero entre ${minRating} y ${maxRating}`);
        } else validRatings.push(review.rating);
        if (!realDate(review.date) || review.date > today) err(`${rp}.date`, 'fecha real no futura requerida');
        if (isDemo && review.demo !== true) err(`${rp}.demo`, 'cada reseña de demostración debe llevar demo: true');
      });
    }
    const average = validRatings.length ? validRatings.reduce((sum, value) => sum + value, 0) / validRatings.length : null;
    const media = dish.media;
    if (!isObj(media)) err(`${path}.media`, 'falta media');
    else {
      if (!isStr(media.poster) || !/^assets\/posters\/[a-z0-9-]+\.(webp|jpg|png)$/.test(media.poster)) {
        err(`${path}.media.poster`, 'debe seguir assets/posters/<nombre>.webp|jpg|png');
      }
      checkModel(`${path}.media.model`, media.model);
    }
    rows.push({ id: dish.id, price: moneyFormatter && isNum(dish.price) ? moneyFormatter.format(dish.price) : String(dish.price), rating: average === null ? '–' : `${average.toFixed(1)} (${validRatings.length})`, model: dish.media?.model?.status ?? 'desconocido' });
  });
  for (const categoryId of categoryIds) if (!usedCategories.has(categoryId)) warn('categories', `la categoría ${categoryId} no tiene platos`);
}

// Report.
console.log(`FoodVision menu validator v3.0.0\nArchivo: ${file}`);
if (rows.length) {
  console.log('\nResumen:');
  for (const row of rows) console.log(`  ${String(row.id).padEnd(22)} ${String(row.price).padEnd(14)} rating ${String(row.rating).padEnd(9)} modelo ${row.model}`);
}
if (notes.length) console.log(`\nNotas de escala:\n${notes.map(note => `  - ${note}`).join('\n')}`);
if (warnings.length) console.log(`\nAdvertencias (${warnings.length}):\n${warnings.map(message => `  - ${message}`).join('\n')}`);
if (errors.length) {
  console.error(`\nErrores (${errors.length}):\n${errors.map(message => `  - ${message}`).join('\n')}`);
  process.exit(1);
}
console.log('\nOK: estructura y coherencia declarada del menú sin errores.');
console.log('Límite: este resultado NO inspecciona GLB, NO verifica hashes contra archivos reales, NO confirma licencias online y NO garantiza AR en el dispositivo.');