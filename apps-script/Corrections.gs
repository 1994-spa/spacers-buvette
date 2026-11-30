// ═══════════════════════════════════════════════════════════════════════════
// CORRECTIONS DU 30/11/2026 — à la suite de l'audit du CRM buvette
// ───────────────────────────────────────────────────────────────────────────
// Corrections de données faites PAR SCRIPT (aucune saisie à la main dans le Sheet), une seule
// fois : la propriété MIG_CORRECTIONS_20261130 garde la date et le compte rendu du passage.
// Lancée une fois à la main : Apps Script → choisir corrections20261130 → ▶ Exécuter. Pas depuis un
// déclencheur (elle refait rapprochement CB, détail et matchs : trop long derrière le traitement des billets).
// Une étape en échec est relancée au passage suivant ; les étapes réussies ne sont pas refaites.
//
//  1. 📦 PRODUITS : TVA à 20 % pour toutes les boissons (règle BGH ; le calcul l'applique déjà).
//  2. 🛒 ACHATS : ajout de la facture Crouzil 00-2026111925 du 25/11/2026 (15 fûts Silver Blonde,
//     1 280,09 € HT, déposée au Drive le 26/11, jamais saisie) ; QUANTITÉ « FUT 15 » sur la facture
//     00-2026110015 du 02/11, restée vide (ses 15 fûts sortaient du prix moyen pondéré).
//     Instantané pris avant écriture, journal dans ⚙️ journal achats. Puis doublons recalculés
//     avec la règle resserrée (Achats.gs : 3 jours au lieu de 31).
//  3. 📊 TABLEAU DE BORD : formules du rapprochement des achats sans le CO2 (hors prix du fût).
//  4. 🧾 VENTES : en-têtes des colonnes produit alignés sur 📦 PRODUITS (« Bière 25cl » → « Bière 30cl »).
//  5. Paris : ticket TPE de B2 corrigé (872,20 € au lieu de 680,10 €, retour TPE du 30/11) ;
//     💳 RAPPROCHEMENT CB recalculé (résumé par match lu par 📅 MATCHS : écart CB, désoiffeur).
//  6. 🥤 DÉTAIL BUVETTE : matchs 26-27 dégelés et refigés (HT à 20 %, CA ramené aux tickets à Tours).
// ═══════════════════════════════════════════════════════════════════════════

const CORR_30NOV = 'MIG_CORRECTIONS_20261130';

function corrections20261130() { return corrections20261130_(true); }

function corrections20261130_(forcer) {
  const p = PropertiesService.getScriptProperties();
  const etat = p.getProperty(CORR_30NOV) || '';
  const enCours = /^EN COURS/.test(etat) && Date.now() - Number(etat.split(' ')[2] || 0) < 600000;
  if (enCours) return etat;                          // un autre passage tourne (déclencheur + exécution à la main)
  if (etat && !/^(EN COURS|ÉCHEC)/.test(etat) && !forcer) return etat;   // déjà fait
  p.setProperty(CORR_30NOV, 'EN COURS ' + Date.now());
  const ss = SpreadsheetApp.getActiveSpreadsheet(), journal = [];
  const reussies = (etat.match(/✅ [^|:]+?(?= :| \||$)/g) || []).map(function (x) { return x.slice(2).trim(); });
  let echecs = 0;
  const etape = function (nom, fn) {
    if (reussies.indexOf(nom) >= 0 && nom !== '📅 MATCHS') { journal.push('✅ ' + nom + ' : déjà fait'); return; }
    try { const r = fn(); journal.push('✅ ' + nom + (r ? ' : ' + r : '')); }
    catch (e) { echecs++; journal.push('❌ ' + nom + ' : ' + (e && e.message || e)); }
  };

  etape('TVA 20 % dans 📦 PRODUITS', function () {
    const sh = ss.getSheetByName(ONG.PRODUITS); if (!sh) return 'onglet absent';
    const h = entete_(sh), iT = h.indexOf('TVA'), iF = h.indexOf('FAMILLE'), iR = h.indexOf('RÉF');
    if (iT < 0) return 'colonne TVA absente';
    const d = donnees_(sh); let n = 0;
    d.forEach(function (r, k) {
      if (!String(r[iR] || '').trim() || /consigne/i.test(String(r[iF] || ''))) return;
      if (Number(r[iT]) !== 0.2) { sh.getRange(k + 2, iT + 1).setValue(0.2); n++; }
    });
    return n + ' produit(s) passé(s) à 20 %';
  });

  etape('Factures Crouzil dans 🛒 ACHATS', function () {
    const sh = feuille_('ACHATS'); if (!sh) return 'onglet absent';
    const h = entete_(sh), X = achatsIdx_(h), d = donnees_(sh), faits = [];
    achatsInstantanePrendre_(h, d, X);
    const aPiece = function (r, num) { return String(r[X.pc] || '').replace(/\s/g, '').indexOf(num) >= 0 && String(r[X.src] || '') !== 'Pennylane'; };
    // QUANTITÉ manquante sur la facture du 02/11
    if (X.qte >= 0) d.forEach(function (r, k) {
      if (aPiece(r, '00-2026110015') && !String(r[X.qte] || '').trim()) {
        sh.getRange(k + 2, X.qte + 1).setValue('FUT 15');
        faits.push('QUANTITÉ FUT 15 sur 00-2026110015 (02/11)');
      }
    });
    // Facture du 25/11 absente
    if (!d.some(function (r) { return aPiece(r, '00-2026111925'); })) {
      const o = { date: new Date('2026-11-25T12:00:00'), src: 'Facture Drive',
        lib: 'CROUZIL FRERES — Bière fût Silver Blonde 4,1° 15 × 30 L (produit 1 125,00 € + accise 152,10 € + frais 2,99 €), hors consigne de fût (450,00 € consignés, 420,00 € déconsignés)',
        cpt: 607100000, mt: 1280.09, sai: '2026-2027', mois: new Date('2026-11-01T12:00:00'), pc: '00-2026111925', id: '', ctrl: '', qte: 'FUT 15' };
      const ligne = h.map(function () { return ''; });
      Object.keys(o).forEach(function (k) { if (X[k] != null && X[k] >= 0) ligne[X[k]] = o[k]; });
      sh.getRange(sh.getLastRow() + 1, 1, 1, h.length).setValues([ligne]);
      faits.push('ajout de 00-2026111925 (25/11, 15 fûts, 1 280,09 € HT)');
    }
    if (faits.length) achatsJournaliser_('correction', 'corrections du 30/11/2026 (audit du CRM buvette)', faits);
    achatsTrier_(sh, h, X);
    let rap = '';
    try { rap = achatsRapprocher_().resume; } catch (e) { rap = 'doublons non recalculés : ' + e.message; }
    return (faits.join(' ; ') || 'rien à faire') + ' · ' + rap;
  });

  etape('Rapprochement des achats sans CO2 (📊 TABLEAU DE BORD)', function () {
    const nr = ss.getRangeByName('STOCK_DEBUT'); if (!nr) throw new Error('plage STOCK_DEBUT absente');
    const sh = nr.getSheet(), r0 = nr.getRow();          // ligne « Stock au début » ; achats juste au-dessus
    const AC = "'" + ONG.ACHATS + "'!", sansDoublon = 'ISERROR(SEARCH("hors total",' + AC + 'J2:J))';
    const ecocups = '((' + AC + 'D2:D="606300000")+(' + AC + 'D2:D=606300000))', saisonAc = '(' + AC + 'F2:F=$B$4)';
    const horsCo2 = 'ISERROR(SEARCH("CO2",' + AC + 'K2:K))';
    if (!/^Achats boissons/.test(String(sh.getRange(r0 - 1, 1).getValue()))) throw new Error('ligne des achats introuvable au-dessus de STOCK_DEBUT : rien modifié');
    sh.getRange(r0 - 1, 1).setValue('Achats boissons facturés (Drive ↔ Pennylane, hors doublons, écocups, CO2 et frais)');
    sh.getRange(r0 - 1, 2).setFormula(f_('=SUMPRODUCT(' + saisonAc + '*(1-' + ecocups + ')*' + sansDoublon + '*' + horsCo2 + '*N(' + AC + 'E2:E))'));
    if (/^dont écocups/.test(String(sh.getRange(r0 + 6, 1).getValue()))) {
      sh.getRange(r0 + 6, 1).setValue('dont écocups 606300000 et CO2 / frais écartés (parc réutilisable, consommables hors fût)');
      sh.getRange(r0 + 6, 2).setFormula(f_('=SUMPRODUCT(' + saisonAc + '*(' + ecocups + '+(1-' + ecocups + ')*(1-' + horsCo2 + '))*N(' + AC + 'E2:E))'));
    }
    return 'ligne ' + (r0 - 1);
  });

  etape('En-têtes produit de 🧾 VENTES', function () {
    const sh = feuille_('VENTES'); if (!sh || sh.getLastColumn() <= PIL_NB) return 'rien';
    const cols = pilColsVentes_(), h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), faits = [];
    if (h.indexOf('Paiement') !== PIL_NB + cols.length) return 'colonnes non alignées : rien modifié';
    cols.forEach(function (ref, k) {
      const nom = pilProd_(ref).nom;
      if (nom && h[PIL_NB + k] !== nom) { sh.getRange(1, PIL_NB + k + 1).setValue(nom); faits.push(h[PIL_NB + k] + ' → ' + nom); }
    });
    return faits.join(', ') || 'déjà à jour';
  });

  // Retour TPE de Paris donné par Clément le 30/11 : 6053438-001 = 680,10 € (B1), 6053438-002 =
  // 872,20 € (B2), 6053438-003 = 381,60 € (B3). Le ticket de B2 avait été saisi à 680,10 € (recopie
  // de B1). On corrige la clôture enregistrée ; l'ancienne valeur est gardée dans tpeAvant.
  etape('Ticket TPE de B2 à Paris', function () {
    const id = 'PAR-28-11', all = pilProp_('PIL_CLOTURE_' + id, {}), c = all['Buvette 2'];
    if (!c) throw new Error('clôture de la Buvette 2 introuvable pour ' + id);
    if (Number(c.tpe) === 872.2) return 'déjà à 872,20 €';
    c.tpeAvant = c.tpe; c.tpe = 872.2; c.tpeId = c.tpeId || '6053438-002';
    c.ecartCb = c.cb == null ? null : Math.round((872.2 - Number(c.cb)) * 100) / 100;
    c.tpeCorrige = '30/11/2026 : retour TPE 6053438-002 (872,20 €) ; le ticket saisi recopiait celui de B1 (680,10 €)';
    all['Buvette 2'] = c;
    pilSetProp_('PIL_CLOTURE_' + id, all);
    return c.tpeAvant + ' → 872,20 € · écart CB B2 ' + c.ecartCb + ' €';
  });

  etape('💳 Rapprochement CB', function () { const n = rapprochementCB(true); return String(n == null ? '' : n).slice(0, 300); });

  etape('🥤 Détail buvette 26-27 refigé', function () {
    const arch = pilDetailArchive_(), d = arch.getDataRange().getValues();
    if (d.length < 2) { pilotageDetailBuvette(true); return 'archive vide'; }
    // Copie de l'archive avant tout effacement (règle : jamais d'effacement avant écriture réussie)
    const nomCopie = '⚙️ détail buvette archive avant 30-11';
    if (!ss.getSheetByName(nomCopie)) { const cp = arch.copyTo(ss); cp.setName(nomCopie); cp.hideSheet(); }
    const garde = d.slice(1).filter(function (r) { return String(r[0]) !== '2026-2027'; });
    const n = d.length - 1 - garde.length;
    if (garde.length) arch.getRange(2, 1, garde.length, d[0].length).setValues(garde);       // écrire d'abord…
    if (d.length - 1 > garde.length) arch.getRange(2 + garde.length, 1, d.length - 1 - garde.length, d[0].length).clearContent();   // …puis vider le reste
    SpreadsheetApp.flush();
    pilotageDetailBuvette(true);
    return n + ' ligne(s) dégelée(s) puis recalculée(s)';
  });

  etape('📅 MATCHS', function () { majMatchs(true); return 'recalculé'; });

  // Le compte rendu commence par ÉCHEC tant qu'une étape a échoué : un passage non forcé la relancera.
  const res = (echecs ? 'ÉCHEC ' : '') + new Date().toISOString() + ' · ' + journal.join(' | ');
  p.setProperty(CORR_30NOV, res.slice(0, 8000));
  Logger.log(res);
  return res;
}
