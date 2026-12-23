// Règles de Pilotage.gs corrigées le 23/12 (audit, suite) : rejouées hors d'Apps Script.
//   1. pilDashboard_ compte comme 📅 MATCHS (bénévoles exclus, CA hors consignes, gobelets seuls ≠ vente, annulation −1)
//   2. pilGraphiques_ (saison) : même règle de vente
//   3. pilIdMatch_ : ID déjà pris (autre saison, propriétés) → suffixe -AA ; aucun ID existant renommé
//   4. pilEnregistrerPrepa_ : le jour d'un match, préparer un match futur ne déplace pas le match actif
//   5. pilotageTraiterBillets : passage unique (PIL_TB_RUN) et idVente transmis à la fidélité
//   6. pilEnregistrerInventaire_ : plus de majMatchs sous verrou
// Le fichier de production est chargé tel quel ; seuls les services Google sont simulés.
//   node regles-pilotage.test.js
const fs = require('fs'), path = require('path');

let props = {}, logs = [], verrouLibre = true, toasts = [];
global.PropertiesService = { getScriptProperties: () => ({
  getProperty: k => (k in props ? props[k] : null),
  setProperty: (k, v) => { props[k] = String(v); },
  deleteProperty: k => { delete props[k]; },
  getProperties: () => Object.assign({}, props) }) };
global.CacheService = { getScriptCache: () => ({ get: () => null, getAll: () => ({}), put: () => {}, putAll: () => {}, remove: () => {} }) };
global.LockService = { getScriptLock: () => ({ tryLock: () => verrouLibre, waitLock: () => {}, releaseLock: () => {} }) };
global.Logger = { log: m => logs.push(String(m)) };
global.Utilities = { formatDate: (d, tz, f) => {
  const x = new Date(d);
  if (f === 'yyyy-MM-dd') return x.toISOString().slice(0, 10);
  return x.toISOString().slice(11, 16); }, sleep: () => {} };
global.Session = { getScriptTimeZone: () => 'UTC' };
global.ScriptApp = { getProjectTriggers: () => [{ getHandlerFunction: () => 'pilotageRechauffer' }], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => {} }) }) }) };
global.UrlFetchApp = { fetch: () => { throw new Error('aucun appel réseau attendu'); } };

class Feuille {
  constructor(d) { this.d = d; }
  getLastRow() { return this.d.length; }
  getLastColumn() { return Math.max(1, ...this.d.map(r => r.length)); }
  getDataRange() { return this.getRange(1, 1, this.d.length, this.getLastColumn()); }
  getRange(l, c, nl = 1, nc = 1) {
    const sh = this;
    return {
      getValues() { const o = []; for (let i = 0; i < nl; i++) { const r = sh.d[l - 1 + i] || []; o.push(Array.from({ length: nc }, (_, j) => r[c - 1 + j] ?? '')); } return o; },
      setValues(v) { v.forEach((row, i) => { const li = l - 1 + i; while (sh.d.length <= li) sh.d.push([]); row.forEach((x, j) => { sh.d[li][c - 1 + j] = x; }); }); return this; },
      setValue(x) { return this.setValues([[x]]); }
    };
  }
  appendRow(r) { this.d.push(r.slice()); }
  getName() { return 'x'; }
}
let feuilles = {};
global.feuille_ = c => feuilles[c] || null;
const FAUX_SS = { toast: m => toasts.push(m), getSheetByName: () => null, getRangeByName: () => null };
global.SpreadsheetApp = { getActive: () => FAUX_SS, getActiveSpreadsheet: () => FAUX_SS, getUi: () => { throw new Error('pas d UI'); } };
global.ONG = { PRODUITS: '📦 PRODUITS' };
global.styleEntete_ = () => {};
global.ligneMatch_ = (h, o) => h.map(k => o[k] ?? '');
let majMatchsAppels = 0;
global.majMatchs = () => { majMatchsAppels++; };
global.pilotageDetailBuvette = () => {}; global.graphiquesMaj = () => {}; global.pennylaneImportAuto_ = () => {};
let lotRecu = null;
global._fidCrediterLot_ = (credits) => { lotRecu = credits; return { ecrites: credits.map(c => String(c.carte).toLowerCase()), echouees: [] }; };

const code = fs.readFileSync(path.join(__dirname, '..', 'Pilotage.gs'), 'utf8');
const M = eval(code + `
; ({ dashboard: pilDashboard_, graphiques: pilGraphiques_, idMatch: pilIdMatch_, prepa: pilEnregistrerPrepa_,
     corriger: pilCorrigerAdversaires_, traiter: pilotageTraiterBillets, inventaire: pilEnregistrerInventaire_,
     I: PIL_I, NB: PIL_NB, cols: PIL_LIVE_COLS,
     brancher: function (nom, f) { eval(nom + ' = f'); } })`);
// Tickie et instantanés : hors périmètre de ces tests
let EVS = [];
M.brancher('pilMatchsTickie_', () => EVS);
M.brancher('pilBilletterieServie_', () => null);
M.brancher('pilStocksDepart_', () => ({}));
M.brancher('pilAffluence_', () => {});
M.brancher('pilJournal_', () => {});
M.brancher('pilEventParMatch_', () => ({}));
M.brancher('pilIndexBillets_', () => ({}));

let ok = 0, ko = 0;
const verif = (nom, cond, detail) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); } };

// ── Feuilles de base ────────────────────────────────────────────────────────
const COLS = ['P01_25', 'P01_50', 'P02_COCA', 'P02_ORAN', 'P02_ICET', 'P02_SCHW', 'P03', 'P04', 'P02_COCZ', 'P05_PECHE'];
props.PIL_COLS_VENTES = JSON.stringify(COLS);
const HV = M.cols.concat(COLS).concat(['Paiement']);
const I = M.I, NB = M.NB, PAY = NB + COLS.length;
function vente(o) {
  const r = Array(HV.length).fill('');
  r[I['Horodatage']] = o.ts || '2027-01-16T19:00:00Z'; r[I['ID vente']] = o.id; r[I['ID_MATCH']] = o.m || 'SAI-16-01';
  r[I['Buvette']] = o.b || 'Buvette 1'; r[I['Total €']] = o.tot || 0; r[I['Consignes +']] = o.cp || 0; r[I['Consignes rendues']] = o.cr || 0;
  r[I['Fidélité']] = o.fid || ''; r[I['ID billet']] = o.billet || ''; r[I['Tarif billet']] = o.tarif || '';
  Object.entries(o.art || {}).forEach(([ref, q]) => { r[NB + COLS.indexOf(ref)] = q; });
  r[PAY] = o.pay || 'CB';
  return r;
}
const HM = ['ID_MATCH', 'SAISON', 'DATE', 'ADVERSAIRE', 'AFFLUENCE', 'TICKIE_EVENT_ID'];
function baseMatchs() {
  return new Feuille([HM,
    ['SAI-16-01', '2026-2027', new Date('2027-01-16T12:00:00Z'), 'Saint-Nazaire', 900, 'ev-sai'],
    ['NAR-10-10', '2026-2027', new Date('2026-10-10T12:00:00Z'), 'Narbonne', 1200, 'ev-nar']]);
}

// ══ 1. Tableau de bord en direct ══════════════════════════════════════════
console.log('\n1. Tableau de bord en direct = 📅 MATCHS');
feuilles = { MATCHS: baseMatchs(), VENTES: new Feuille([HV,
  vente({ id: 'v1', tot: 10, cp: 2, art: { P01_25: 2 }, billet: 'b1', tarif: 'Plein tarif' }),        // 8 € boissons + 2 consignes
  vente({ id: 'v2', tot: 6, art: { P01_50: 1 }, pay: 'ESP' }),
  vente({ id: 'v3', tot: -2, cr: 2, pay: 'ESP' }),                                                       // remboursement de 2 gobelets seul
  vente({ id: 'v4', tot: 0, art: { P03: 1 }, pay: 'BENEVOLE' }),                                          // bénévole
  vente({ id: 'v5', tot: 0, cp: 0, art: { P01_25: 1 }, billet: 'b5', tarif: 'AISC' }),                   // boisson offerte sur billet : 0 €, c'est une vente
  vente({ id: 'v6', tot: 4, art: { P01_25: 1 }, b: 'Buvette 2' }),
  vente({ id: 'v6-ANN', tot: -4, art: { P01_25: -1 }, b: 'Buvette 2', fid: 'annulation de v6' })]),
  DETAIL: null };
EVS = [{ id: 'ev-sai', nom: "Spacer's vs Saint-Nazaire", dateMatch: '2027-01-16' }];
let d = M.dashboard('ev-sai');
verif('ventes = 3 (v1, v2, v5 ; v6 et son annulation s\'annulent ; ni bénévole ni gobelets seuls)', d.buvette.ventes === 3, d.buvette.ventes);
verif('CA = 14 € hors consignes (8 + 6 + 0 + 0 + 4 − 4)', d.buvette.ca === 14, d.buvette.ca);
verif('annulation comptée une fois', d.buvette.annulations === 1, d.buvette.annulations);
verif('Buvette 1 : 3 ventes, CA 14 €', d.buvette.parBuvette['Buvette 1'].ventes === 3 && d.buvette.parBuvette['Buvette 1'].ca === 14, d.buvette.parBuvette['Buvette 1']);
verif('Buvette 2 : 0 vente nette, CA 0 €', d.buvette.parBuvette['Buvette 2'].ventes === 0 && d.buvette.parBuvette['Buvette 2'].ca === 0, d.buvette.parBuvette['Buvette 2']);
verif('eau offerte au bénévole hors quantités vendues', d.buvette.parProduit.P03.qte === 0, d.buvette.parProduit.P03);
verif('encaissements CB/ESP gardent les consignes', d.buvette.paiement.CB === 10 && d.buvette.paiement.ESP === 4, d.buvette.paiement);
verif('ventes reliées à un billet : 2', d.buvette.reliees.ventes === 2, d.buvette.reliees);

// ══ 2. Graphiques de saison : même règle de vente ═════════════════════════
console.log('\n2. Graphiques de saison');
const g = d.saison.matchs.find(m => m.id === 'SAI-16-01');
verif('saison : 3 ventes (la boisson offerte à 0 € compte, les gobelets seuls non)', g && g.ventes === 3, g);
const sv = Object.values(d.serie).reduce((a, p) => a + p.ventes, 0);
verif('série du match : 3 ventes hors paire annulée', sv === 3, sv);

// ══ 3. ID_MATCH sans année ═══════════════════════════════════════════════
console.log('\n3. ID_MATCH : suffixe -AA si l\'ID est déjà pris');
feuilles = { MATCHS: baseMatchs() };
let id = M.idMatch({ id: 'ev-sai-27', nom: "Spacer's vs Saint-Nazaire", dateMatch: '2028-01-16' }, true);
verif('même adversaire, même jour, autre saison → SAI-16-01-28', id === 'SAI-16-01-28', id);
verif('SAI-16-01 n\'est pas renommé', feuilles.MATCHS.d[1][0] === 'SAI-16-01');
props['PIL_CLOTURE_POI-17-12'] = '{}';
id = M.idMatch({ id: 'ev-poi', nom: "Spacer's vs Poitiers", dateMatch: '2026-12-17' }, true);
verif('clôture déjà enregistrée pour POI-17-12 → POI-17-12-26', id === 'POI-17-12-26', id);
id = M.idMatch({ id: 'ev-cha', nom: "Spacer's vs Chaumont", dateMatch: '2027-01-12' }, true);
verif('ID libre : pas de suffixe', id === 'CHA-12-01', id);
id = M.idMatch({ id: 'ev-sai-27', nom: "Spacer's vs Saint-Nazaire", dateMatch: '2028-01-16' }, false);
verif('relu par l\'événement Tickie : même ID', id === 'SAI-16-01-28', id);
// Correction d'adversaire : l'ID corrigé suit la même règle
const HMA = ['ID_MATCH', 'DATE', 'ADVERSAIRE', 'TICKIE_EVENT_ID'];
feuilles = { MATCHS: new Feuille([HMA, ['NIC-05-12', new Date('2026-12-05T12:00:00Z'), 'Nice', 'ev-nic26'],
  ['NAN-05-12', new Date('2027-12-05T12:00:00Z'), 'Nantes', 'ev-nic27']]) };
M.brancher('pilCompterRefs_', () => 0);
const rap = M.corriger([{ id: 'ev-nic27', nom: "Spacer's vs Nice", dateMatch: '2027-12-05' }]);
verif('correction d\'adversaire : NAN-05-12 → NIC-05-12-27 (NIC-05-12 déjà pris)', feuilles.MATCHS.d[2][0] === 'NIC-05-12-27', [feuilles.MATCHS.d[2][0], rap]);
verif('NIC-05-12 de la saison d\'avant intact', feuilles.MATCHS.d[1][0] === 'NIC-05-12');
const rap2 = M.corriger([{ id: 'ev-nic27', nom: "Spacer's vs Nice", dateMatch: '2027-12-05' }]);
verif('relancée : rien à corriger (ID suffixé reconnu)', rap2.length === 0 && feuilles.MATCHS.d[2][0] === 'NIC-05-12-27', rap2);

// ══ 4. Préparation d'un match futur le jour d'un match ═══════════════════
console.log('\n4. Préparation le jour d\'un match');
const auj = new Date().toISOString().slice(0, 10), dem = new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10);
feuilles = { MATCHS: new Feuille([HM, ['DUJ-01-01', '2026-2027', new Date(auj + 'T12:00:00Z'), 'Dujour', 0, 'ev-auj']]) };
EVS = [{ id: 'ev-auj', nom: "Spacer's vs Dujour", dateMatch: auj }, { id: 'ev-fut', nom: "Spacer's vs Futur", dateMatch: dem }];
M.brancher('pilModeDirect_', () => {}); M.brancher('pilLignesStock_', () => [['FUT']]);
props.PIL_MATCH_ACTIF = JSON.stringify({ eventId: 'ev-auj', idMatch: 'DUJ-01-01' });
let res = M.prepa('ev-fut', { 'Buvette 1': { FUT: 2 } });
verif('le match du jour reste actif', JSON.parse(props.PIL_MATCH_ACTIF).idMatch === 'DUJ-01-01', props.PIL_MATCH_ACTIF);
verif('réponse actif:false + message clair', res.actif === false && /reste le match actif/.test(res.message), res);
verif('la préparation est bien enregistrée', !!props['PIL_PREPA_' + res.idMatch]);
props.PIL_MATCH_ACTIF = JSON.stringify({ eventId: 'ev-old', idMatch: 'OLD-01-01' });
feuilles.MATCHS.d.push(['OLD-01-01', '2026-2027', new Date('2026-10-01T12:00:00Z'), 'Old', 0, 'ev-old']);
res = M.prepa('ev-fut', { 'Buvette 1': { FUT: 2 } });
verif('match actif passé : le match préparé devient actif', res.actif === true && JSON.parse(props.PIL_MATCH_ACTIF).idMatch === res.idMatch, res);

// ══ 5. Liaison des billets : passage unique + idVente ════════════════════
console.log('\n5. Liaison des billets');
props.PIL_SYNC = String(Date.now());
feuilles = { MATCHS: baseMatchs(), VENTES: new Feuille([HV,
  vente({ id: 'vf1', tot: 9, art: { P01_25: 2 }, billet: 'tk1' })]) };
M.brancher('pilApi_', (base, chemin) => { if (/tickets\/tk1/.test(chemin)) return { id: 'tk1', customerId: 'c1', ticketName: 'Plein tarif', email: 'a@b.fr', name: 'A B' }; return { rows: [] }; });
M.brancher('pilClientBillet_', x => ({ id: x.id, customerId: x.customerId, tarif: 'Plein tarif', email: 'a@b.fr', nom: 'A B' }));
props.PIL_TB_RUN = String(Date.now() - 60000);   // un passage a démarré il y a 1 min
M.traiter();
verif('passage en cours depuis 1 min : ignoré, rien de crédité', lotRecu === null && /déjà en cours/.test(logs.join('\n')));
verif('le jeton du passage en cours n\'est pas effacé', !!props.PIL_TB_RUN);
props.PIL_TB_RUN = String(Date.now() - 8 * 60000);  // jeton abandonné (passage tué)
M.traiter();
verif('jeton de plus de 7 min : passage fait', Array.isArray(lotRecu) && lotRecu.length === 1, lotRecu);
verif('idVente transmis à la fidélité', lotRecu && lotRecu[0].idVente === 'vf1', lotRecu);
verif('jeton effacé en fin de passage', props.PIL_TB_RUN === undefined);
lotRecu = null; verrouLibre = false; props.PIL_TB_RUN = undefined; delete props.PIL_TB_RUN;
feuilles.VENTES.d.push(vente({ id: 'vf2', tot: 4, art: { P01_25: 1 }, billet: 'tk1' }));
M.traiter();
verif('verrou occupé : passage ignoré', lotRecu === null);
verrouLibre = true;

// ══ 6. Inventaire du tableau de bord : pas de majMatchs sous verrou ═══════
console.log('\n6. Inventaire du tableau de bord');
feuilles = { MATCHS: baseMatchs() }; EVS = [{ id: 'ev-sai', nom: "Spacer's vs Saint-Nazaire", dateMatch: '2027-01-16' }];
M.brancher('pilMajStock_', () => {}); M.brancher('pilNormInventaire_', x => Object.assign({}, x));
majMatchsAppels = 0;
M.inventaire('ev-sai', { 'Bénévoles': { P03: 3 } });
verif('majMatchs non appelé', majMatchsAppels === 0, majMatchsAppels);

console.log('\n' + ok + ' réussis, ' + ko + ' échoués');
process.exit(ko ? 1 : 0);
