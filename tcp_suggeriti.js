// =============================================================================
//  S.R.C - Scheda "Suggeriti" (VERSIONE DI PROVA)
//  Caricato dalla finestra monitor. Legge viaggi, riutilizzi e tratte dal
//  local storage e propone gli abbinamenti. Nel local storage scrive solo
//  tcp_sug_regole (regole extra) e tcp_sug_ignorate (coppie nascoste)
//  e tcp_sug_visti (viaggi gia' visti, per segnalare le proposte nuove). Comuni, CAP e km dai porti arrivano da tcp_dati.js.
// =============================================================================
(function () {
'use strict';
var COM = '', CAP = '', pronto = false;   // arrivano da tcp_dati.js

// Regole modificabili dalla scheda (valgono finche' la finestra resta aperta)
var R = { kmMax: 300, kmMattina: 200, kmDopo: 450, oreScarico: 2, velocita: 80, ritardo: 60, oraDopo: 12, risparmio: 20, simile: 60, chiusura: 12, autisti: 4 };
var MIN_SCARICO_VELOCE = 30;   // minuti: lo scarico piu' rapido previsto
var PESO_STRETTA = 50;         // una proposta stretta "vale" 50 km in piu'
var PESO_ORARIO = 20;          // orario da confermare: 20 km in piu'
var filtro = { carrier: '', sbarco: [], imbarco: [], dal: '', al: '', conProposte: true, nuove: false, cerca: '' };
var ultimo = null;

// \u2500\u2500 Utilita' \u2500\u2500
function leggi(k) { try { return JSON.parse(localStorage.getItem(k) || '[]') || []; } catch (e) { return []; } }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function norm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim(); }
function sid(o) { return String(o.id || '').replace(/[^a-z0-9]/gi, '_') + '_' + String(o.traffic || '').toLowerCase().charAt(0); }
function due(n) { return (n < 10 ? '0' : '') + n; }
function ora(min) { min = Math.round(min); var g = Math.floor(min / 1440); min -= g * 1440; return due(Math.floor(min / 60)) + ':' + due(min % 60) + (g > 0 ? ' (+' + g + 'g)' : ''); }
var GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
function gma(d) { return GG[d.getDay()] + ' ' + due(d.getDate()) + '/' + due(d.getMonth() + 1); }
function compat(ic, ec) { if (ic === "20'") return ec === "20'"; if (ic === '40HC') return ec === "40'" || ec === '40HC'; if (ic === "40'") return ec === "40'"; return false; }
function mediana(a) { if (!a.length) return 0; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }

function quando(s) {
    var m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{2})(?:,?\s*(\d{1,2}):(\d{2}))?/);
    if (!m) return null;
    var g = new Date(2000 + (+m[3]), m[2] - 1, +m[1]);
    var min = m[4] === undefined ? 0 : (+m[4]) * 60 + (+m[5]);
    return { giorno: g, min: min, noto: min > 0 };   // 00:00 = orario da comunicare
}
function giorniTra(a, b) { return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000); }

function pasquetta(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
        h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
        mese = Math.floor((h + l - 7 * m + 114) / 31), gg = (h + l - 7 * m + 114) % 31 + 1;
    return new Date(y, mese - 1, gg + 1);
}
var FESTE = ['1-1', '6-1', '25-4', '1-5', '2-6', '15-8', '4-10', '1-11', '8-12', '25-12', '26-12'];
function nonLavorativo(d) {
    if (d.getDay() === 0 || d.getDay() === 6) return true;
    if (FESTE.indexOf(d.getDate() + '-' + (d.getMonth() + 1)) >= 0) return true;
    return d.getTime() === pasquetta(d.getFullYear()).getTime();
}

// Primo giorno di ricarico ancora programmabile: domani. Dalle 12 e' chiuso il programma del prossimo
// giorno lavorativo (venerdi' quello di lunedi'), che resta chiuso per tutto il fine settimana e i festivi.
function primoGiorno() {
    var n = new Date(), g = function (k) { return new Date(n.getFullYear(), n.getMonth(), n.getDate() + k); };
    if (!nonLavorativo(g(0)) && n.getHours() * 60 + n.getMinutes() < R.chiusura * 60) return g(1);
    var k = 1; while (nonLavorativo(g(k))) k++;
    return g(k + 1);
}

// \u2500\u2500 Localita' \u2500\u2500
var perNome = {}, perCap = {}, SIGLE = {};
function caricaTabelle() {
    COM.split('|').forEach(function (b) {
        var s = b.slice(0, 2); SIGLE[s] = 1;
        b.slice(3).split(';').forEach(function (r) {
            var p = r.split(',');
            (perNome[p[0]] = perNome[p[0]] || []).push({ nome: p[0], pv: s, lat: (+p[1] + 35000) / 1000, lon: (+p[2] + 6000) / 1000 });
        });
    });
    CAP.split('|').forEach(function (b) {
        var s = b.slice(0, 2);
        b.slice(3).split(';').forEach(function (r) { var p = r.split(','); perCap[p[0]] = { nome: 'CAP ' + p[0], pv: s, lat: (+p[1] + 35000) / 1000, lon: (+p[2] + 6000) / 1000 }; });
    });
    COM = CAP = null;
}
function linea(a, b) {
    var r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2), y = Math.sin((b.lon - a.lon) * r / 2);
    return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a.lat * r) * Math.cos(b.lat * r) * y * y));
}
function tappe(addr) {
    return String(addr || '')
        .replace(/(\([A-Z]{2}\s+\d{5}\)|\d{5}\s*\([A-Z]{2}\)|\([A-Z]{2}\)\s*\d{5})\s+(?=[^\s+])/g, '$1 + ')
        .split(/\s+\+\s+/).map(function (x) { return x.trim(); }).filter(Boolean);
}
var memo = {};
function trova(t) {
    if (memo[t] !== undefined) return memo[t];
    var l = sanMarino(t); if (l) return (memo[t] = l);
    l = cerca(t);
    if (l) l = Object.assign({}, l, { cap: (t.match(/(?:^|\D)(\d{5})(?!\d)/) || [])[1] || '', orig: norm(t.replace(/\([^)]*\)?|\d{5}/g, ',').split(',').filter(function (x) { return x.trim(); })[0]) });
    return (memo[t] = l);
}
// San Marino e le sue localita': per posizione e km vale Cerasolo (RN), per indicazione di Vittorio
var CERASOLO = { nome: 'CERASOLO', pv: 'RN', lat: 43.988, lon: 12.530, cap: '47853', orig: 'CERASOLO' };
var RSM = 'SAN MARINO|REPUBBLICA DI SAN MARINO|SAN MARINO CITTA|CITTA DI SAN MARINO|CHIESANUOVA|SERRAVALLE|DOGANA|BORGO MAGGIORE|DOMAGNANO|FAETANO|FIORENTINO|ACQUAVIVA|MONTEGIARDINO|FALCIANO|GALAZZANO|GUALDICCIOLO|ROVERETA|MURATA|CAILUNGO|CA RAGNI|VENTOSO'.split('|');
function sanMarino(t) {
    var cap = (t.match(/(?:^|\D)(\d{5})(?!\d)/) || [])[1] || '', nome = norm(t.replace(/\([^)]*\)?|\d{5}/g, ' ')), rsm = /\(\s*R?\.?\s*S\.?\s*M\.?\s*\)/i.test(t), vuota = /\(\s*\)/.test(t);
    var si = /^4789\d$/.test(cap) || (!cap && RSM.indexOf(nome) >= 0 && (rsm || vuota || (/SAN MARINO/.test(nome) && t.indexOf('(') < 0)));
    return si ? Object.assign({}, CERASOLO, { vera: nome || 'SAN MARINO' }) : null;
}
function cerca(t) {
    var cap = (t.match(/(?:^|\D)(\d{5})(?!\d)/) || [])[1] || '';
    var pv = (t.match(/\(\s*([A-Z]{2})\b[^)]*\)/) || [])[1] || '';
    var pCap = perCap[cap] || null;
    var testo = t.replace(/\([^)]*\)?/g, ',').replace(/\d{5}/g, ',');
    var pezzi = testo.split(/[,;]|\s-\s/).map(norm).filter(Boolean);
    function scegli(nome) {
        var l = perNome[nome]; if (!l) return null;
        var c = pv ? l.filter(function (x) { return x.pv === pv; }) : l;
        if (pv && !c.length && pCap) c = l.filter(function (x) { return linea(x, pCap) < 40; });  // province cambiate nel tempo
        if (!pv && cap) c = pCap ? l.filter(function (x) { return linea(x, pCap) < 40; }) : [];
        if (c.length > 1 && pCap) c = c.slice().sort(function (a, b) { return linea(a, pCap) - linea(b, pCap); }).slice(0, 1);
        return c.length === 1 ? c[0] : null;
    }
    var i, j, k, r;
    for (i = 0; i < pezzi.length; i++) if ((r = scegli(pezzi[i]))) return r;
    // Nome del comune dentro un testo piu' lungo: solo se provincia o CAP confermano
    if ((pv && SIGLE[pv]) || pCap) for (i = pezzi.length - 1; i >= 0; i--) {
        var w = pezzi[i].split(' ');
        for (k = Math.min(w.length, 6); k >= 1; k--) for (j = w.length - k; j >= 0; j--) {
            var n = w.slice(j, j + k).join(' ');
            if (n.length > 3 && (r = scegli(n)) && (!pCap || linea(r, pCap) < 40)) return r;
        }
    }
    // Frazione o nome non ufficiale: uso la posizione del CAP, se la provincia coincide
    if (pCap && pv && pCap.pv === pv) return { nome: pezzi[0] || pCap.nome, pv: pv, lat: pCap.lat, lon: pCap.lon, daCap: true };
    return null;   // estero o non riconosciuta
}
function titolo(l) { return (l.vera || l.nome).toLowerCase().replace(/(^|\s)\S/g, function (c) { return c.toUpperCase(); }) + ' (' + (l.vera ? 'RSM' : l.pv) + ')'; }

var PORTI = { SPZ: { lat: 44.106, lon: 9.862 }, LIV: { lat: 43.580, lon: 10.315 }, GOA: { lat: 44.412, lon: 8.890 } };
function porto(p) {
    if (/spezia/i.test(p)) return 'SPZ'; if (/livorno/i.test(p)) return 'LIV'; if (/genova/i.test(p)) return 'GOA';
    return norm(String(p || '').split(' - ')[0]);
}
function posPorto(p) { var c = porto(p); return PORTI[c] || (perNome[c] && perNome[c].length === 1 ? perNome[c][0] : null); }

// \u2500\u2500 Taratura: km veri delle Tratte salvate contro linea d'aria dello stesso giro \u2500\u2500
function tara() {
    var v = [];
    leggi('tcp_tratte').forEach(function (t) {
        var km = +t.km; if (!(km > 0)) return;
        var punti = [posPorto(t.portoImp)].concat(tappe(t.scarico).map(trova), t.tappa ? [posPorto(t.tappa)] : [], tappe(t.carico).map(trova), [posPorto(t.portoExp)]);
        if (punti.length < 4 || punti.some(function (x) { return !x; })) return;
        var s = 0; for (var i = 1; i < punti.length; i++) s += linea(punti[i - 1], punti[i]);
        if (s > 20) v.push(km / s);
    });
    var f = mediana(v), usa = v.length >= 10 && f >= 1.1 && f <= 1.7;
    var fatt = usa ? f : 1.3;
    var err = v.map(function (x) { return Math.abs(fatt / x - 1); }).sort(function (a, b) { return a - b; });
    return { n: v.length, trovato: f, fattore: fatt, usata: usa, errTipico: mediana(err), err90: err.length ? err[Math.floor(err.length * 0.9)] : 0 };
}

// \u2500\u2500 Km A/R dai porti: file tcp_dati.js, accanto a questo \u2500\u2500
var KM = null, ABB = {};
'DI DEL DELLA DELLO DEI DEGLI DELLE DELL DAL DALL DE'.split(' ').forEach(function (w) { ABB[w] = 'D'; });
'SAN SANTO SANTA SANT SANTI SUL SULL SULLA SULLO SU'.split(' ').forEach(function (w) { ABB[w] = 'S'; });
'NEL NELL NELLA NELLE'.split(' ').forEach(function (w) { ABB[w] = 'N'; });
'AL ALL ALLA AI'.split(' ').forEach(function (w) { ABB[w] = 'A'; }); ABB.IN = 'I';
function corto(x) { return norm(x).split(' ').map(function (w) { return ABB[w] || w; }).join(' '); }
function preparaKm(d) {
    var p = {}; d.porti.forEach(function (c) { p[c] = { nm: {}, cap: {} }; });
    function metti(dove, k, v) { v.forEach(function (x, i) { if (x) p[d.porti[i]][dove][k] = +x; }); }
    d.nm.split('\n').forEach(function (b) { var i = b.indexOf(':'), pv = b.slice(0, i); b.slice(i + 1).split(';').forEach(function (x) { var v = x.split(','); metti('nm', pv + '|' + v[0], v.slice(1)); }); });
    d.cap.split(';').forEach(function (x) { var v = x.split(','); metti('cap', v[0], v.slice(1)); });
    return { porti: p, fonte: d.fonte };
}
var BASE = ((document.currentScript && document.currentScript.src) || '').split('?')[0].replace(/[^\/]*$/, '');
function caricaDati() {
    var sc = document.createElement('script');
    sc.src = BASE + 'tcp_dati.js?v=' + new Date().toISOString().slice(0, 10);   // al massimo uno scaricamento al giorno
    sc.onload = function () {
        try { var d = window.TCP_DATI; COM = d.com; CAP = d.cap; caricaTabelle(); KM = preparaKm(d.km); window.TCP_DATI = null; pronto = true; }
        catch (e) { console.error('[Suggeriti] dati', e); avviso('tcp_dati.js non \u00e8 leggibile: ricaricalo accanto allo script.'); return; }
        aggiorna(); condividiRegole();
    };
    sc.onerror = function () { avviso('Impossibile caricare tcp_dati.js: controlla che sia stato caricato accanto allo script.'); };
    document.head.appendChild(sc);
}
function avviso(t) { var c = document.getElementById('suggeriti-content'); if (c) c.textContent = t; }

// \u2500\u2500 Proposte nuove: usano un import o un export che non c'era l'ultima volta che hai aperto la scheda \u2500\u2500
var VISTI = (function () { var t = null; try { t = localStorage.getItem('tcp_sug_visti'); } catch (e) {} if (t === null) return null; var o = {}; t.split(',').forEach(function (x) { var p = x.split('.'); if (p[0]) o[p[0]] = +p[1]; }); return o; })();
function firma(x) { return x.o.traffic.charAt(0).toLowerCase() + x.h.slice(-9); }
function eNuovo(x) { return !!VISTI && !(VISTI[firma(x)] >= x.tutti.length); }
function aperta() { var t = document.getElementById('t-suggeriti'); return !t || t.classList.contains('on'); }
function segnaVisti() { try { localStorage.setItem('tcp_sug_visti', ultimo.firme); } catch (e) {} }
function linguetta() {
    var b = document.querySelector('.tb[data-t="suggeriti"]'), n = aperta() ? 0 : ultimo.nuove; if (!b) return;
    b.innerHTML = '&#128161; Suggeriti' + (n ? ' <span style="background:#c0392b;color:white;border-radius:9px;padding:1px 7px;font-size:10px;">' + n + (n === 1 ? ' nuova' : ' nuove') + '</span>' : '');
}
// Km di andata e ritorno porto-localita': dal tariffario, altrimenti stimati
function andataRitorno(p, l, fatt) {
    var c = porto(p), t = null;
    if (KM && c) { t = KM.porti[c]; if (!t) Object.keys(KM.porti).forEach(function (k) { if (c.indexOf(k) === 0) t = KM.porti[k]; }); }
    if (t) {
        var v = t.nm[l.pv + '|' + corto(l.orig)] || t.nm[l.pv + '|' + corto(l.nome)] || t.nm['|' + corto(l.nome)] || t.cap[l.cap];
        if (v) return { km: v, vero: true };
    }
    var q = posPorto(p); return q ? { km: 2 * linea(q, l) * fatt, vero: false } : null;
}

// \u2500\u2500 Regole extra: ditta e localita' sono condizioni separate \u2500\u2500
var AZIONI = { preferisci: 'Scarico lento: meglio il giorno dopo', solo: 'Ricarico solo il giorno dopo', ore: 'Ore di scarico', maiI: 'Non proporre mai questo scarico', maiE: 'Non proporre mai questo carico' };
var VUOTA = { ditta: '', loc: '', azione: 'preferisci', ore: 4 };
var bozza = Object.assign({}, VUOTA), inModifica = null, regoleAperte = false;
function parti(t) { return String(t || '').split(',').map(norm).filter(Boolean); }
function regole() {
    return leggi('tcp_sug_regole').filter(function (x) { return x && !x.rimossa && AZIONI[x.azione]; }).map(function (x) {
        if (x.testo && !x.ditta && !x.loc) {   // formato della prima versione: un solo campo di testo
            var p = x.testo.split(',').map(function (y) { return y.trim(); }).filter(Boolean), l = p.length > 1 && perNome[norm(p[p.length - 1])] ? p.pop() : '';
            return { id: 'v' + norm(x.testo + x.azione).replace(/ /g, ''), ditta: p.join(', '), loc: l, azione: x.azione, ore: x.ore };
        }
        return x;
    }).filter(function (x) { return x.ditta || x.loc; });
}
// Le regole rimosse restano segnate, cosi' spariscono anche dall'altra postazione
function rimosse() { return leggi('tcp_sug_regole').filter(function (x) { return x && x.rimossa && x.id; }); }
function salvaRegole(attive, tolte) { localStorage.setItem('tcp_sug_regole', JSON.stringify(attive.concat(tolte || rimosse()))); }
function condividiRegole() {
    var inviate = JSON.stringify(localStorage.getItem('tcp_sug_regole'));
    nuvola('sug-regole', { regole: regole().concat(rimosse()) }).then(function (d) {
        notaReg = '';
        if (JSON.stringify(localStorage.getItem('tcp_sug_regole')) !== inviate) { condividiRegole(); return; }   // modificate nel frattempo
        var prima = JSON.stringify(regole().map(impronta).sort());
        salvaRegole(d.regole.filter(function (x) { return !x.rimossa; }), d.regole.filter(function (x) { return x.rimossa; }));
        if (JSON.stringify(regole().map(impronta).sort()) !== prima) rifai(); else note();
    }).catch(function (e) { notaReg = 'regole solo su questo computer: ' + e.message; note(); });
}
function impronta(x) { return [x.id, x.ditta, x.loc, x.azione, x.ore || ''].join('|'); }
function vale(x, o) {
    var t = String(o.traffic || '').toLowerCase(); if ((x.azione === 'maiE') !== (t === 'export')) return false;
    var d = norm([o.place, o.address, o.branch].join(' ')), l = norm(o.address);
    return parti(x.ditta).every(function (w) { return d.indexOf(w) >= 0; }) && parti(x.loc).every(function (w) { return l.indexOf(w) >= 0; });
}

// \u2500\u2500 Coppie ignorate: solo su questo computer, tolte da sole quando passa la data del carico \u2500\u2500
function ignorate() { var oggi = iso(new Date()); return leggi('tcp_sug_ignorate').filter(function (x) { return x && x.k && x.f >= oggi; }); }
function salvaIgnorate(l) { try { localStorage.setItem('tcp_sug_ignorate', JSON.stringify(l)); return true; } catch (e) { stato('Non salvato: spazio del browser esaurito'); return false; } }
function sigillo(t) { var a = 5381, b = 52711, i; for (i = 0; i < t.length; i++) { var c = t.charCodeAt(i); a = (a * 33 ^ c) >>> 0; b = (b * 31 + c) >>> 0; } return a.toString(36) + b.toString(36); }
function ignora(sigla) {
    var p = null; ultimo.tutti.forEach(function (g) { g.prop.forEach(function (y) { if (y.sigla === sigla) p = y; }); }); if (!p) return;
    var l = ignorate(), breve = function (x) { return x.pos.map(titolo).join(' + ') + ' ' + gma(x.q.giorno) + ' ' + (x.q.noto ? ora(x.q.min) : ''); };
    l.push({ k: p.I.h + '-' + p.E.h, f: iso(p.E.q.giorno), t: p.I.o.carrier + ': ' + breve(p.I).trim() + ' \u2192 ' + breve(p.E).trim() });
    if (salvaIgnorate(l)) { rifai(); stato('Proposta ignorata'); }
}
function pannelloIgnorate() {
    var l = ignorate(); if (!l.length) return '';
    return '<details data-d="ignorate"' + (ignorateAperte ? ' open' : '') + '><summary>Proposte ignorate (' + l.length + ')</summary>'
        + l.map(function (x) { return '<div class="rg">' + esc(x.t) + ' <button class="lk" data-rip="' + esc(x.k) + '">ripristina</button></div>'; }).join('')
        + (l.length > 1 ? '<button class="lk" data-a="ript">ripristina tutte</button>' : '') + '</details>';
}
var ignorateAperte = false;
function regolePer(o, l) { return l.filter(function (x) { return vale(x, o); }); }

function tratti(p) { var s = 0; for (var i = 1; i < p.length; i++) s += linea(p[i - 1], p[i]); return s; }

// \u2500\u2500 Collegamento a Cloudflare (stesso indirizzo e stessa chiave della bacheca) \u2500\u2500
var STRADA = {}, daChiedere = {}, turno = 0, notaKm = '', notaReg = '';
function chiave(a, b) { return a.lat.toFixed(3) + ',' + a.lon.toFixed(3) + '|' + b.lat.toFixed(3) + ',' + b.lon.toFixed(3); }
function nuvola(percorso, corpo) {
    var url = (localStorage.getItem('tcp_bacheca_url') || '').replace(/\/+$/, ''), key = localStorage.getItem('tcp_bacheca_key') || '';
    if (!url || !key) return Promise.reject(new Error('collegamento alla bacheca non configurato'));
    return fetch(url + '/api/' + percorso, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key }, body: JSON.stringify(corpo) })
        .then(function (r) { return r.json().catch(function () { throw new Error(r.status === 404 || r.status === 405 ? 'funzione ' + percorso + ' non ancora pubblicata' : 'errore ' + r.status); }).then(function (d) { if (!r.ok) throw new Error(d.error || 'errore ' + r.status); return d; }); },
              function () { throw new Error('Cloudflare non raggiungibile o funzione ' + percorso + ' non pubblicata'); });
}
// Chiede i km stradali che mancano, poi ricalcola una volta sola
function chiediKm() {
    var l = Object.keys(daChiedere).slice(0, 5000); if (!l.length) return;
    var io = ++turno; notaKm = 'leggo i km stradali\u2026'; note();
    nuvola('sug-km', { coppie: l }).then(function (d) {
        var n = 0; Object.keys(d.km || {}).forEach(function (k) { STRADA[k] = d.km[k]; n++; });
        if (io !== turno) return;
        notaKm = d.avviso || ''; if (n) rifai(); else note();
    }).catch(function (e) { if (io === turno) { notaKm = 'km scarico\u2013carico stimati: ' + e.message; note(); } });
}
function note() { var e = document.getElementById('sug-note'); if (e) e.textContent = [notaKm, notaReg].filter(Boolean).join(' \u00b7 '); }

// \u2500\u2500 Valutazione di una coppia \u2500\u2500
// Motivo dell'ultimo scarto: serve a spiegare perche' un import resta senza proposte
var scarto = '';
function no(m) { scarto = m; return null; }
function valuta(I, E, fatt, rigida) {
    scarto = '';
    if (I.o.carrier !== E.o.carrier || !compat(I.o.cont, E.o.cont)) return null;
    var gg = giorniTra(I.q.giorno, E.q.giorno);
    if (gg !== 0 && gg !== 1) return null;
    if (gg === 1) { var dopo = new Date(I.q.giorno.getFullYear(), I.q.giorno.getMonth(), I.q.giorno.getDate() + 1); if (nonLavorativo(dopo)) return null;
        if (E.q.noto && E.q.min > R.oraDopo * 60) return no('pomeriggio'); }   // giorno dopo: solo carichi del mattino, l'autista non deve restare fermo
    var ult = I.pos[I.pos.length - 1], pri = E.pos[0];
    var limite = gg ? R.kmDopo : R.kmMax;
    var aria = linea(ult, pri), k = chiave(ult, pri), reale = STRADA[k] >= 0;
    if (!reale && STRADA[k] === undefined && aria >= 1 && aria * 1.1 <= limite && !rigida) daChiedere[k] = 1;
    var km = reale ? STRADA[k] : Math.round(aria * fatt);
    if (km > limite) return no('km');
    // Risparmio: due viaggi andata e ritorno dai porti contro porto > scarico > carico > porto.
    // I tratti tra le tappe ci sono in entrambi i casi, quindi contano solo nella percentuale.
    var ultE = E.pos[E.pos.length - 1], i1 = andataRitorno(I.o.port, I.pos[0], fatt), i2 = andataRitorno(I.o.port, ult, fatt), e1 = andataRitorno(E.o.port, pri, fatt), e2 = andataRitorno(E.o.port, ultE, fatt), risp = null, perc = null, vero = false, basso = false;
    if (i1 && i2 && e1 && e2) {
        vero = i1.vero && i2.vero && e1.vero && e2.vero;
        var due2 = (i1.km + i2.km + e1.km + e2.km) / 2 + (tratti(I.pos) + tratti(E.pos)) * fatt;
        risp = Math.round(i2.km / 2 + e1.km / 2 - km);
        perc = due2 > 0 ? Math.round(risp / due2 * 100) : 0;
        // Cercando un porto preciso si vedono anche i riutilizzi poco convenienti, purche' facciano risparmiare qualcosa
        if (perc < R.risparmio) { if (rigida || !(filtro.imbarco.length || filtro.cerca) || risp <= 0) return no('risparmio'); basso = true; }
    }
    var viaggio = Math.max(km, 10) / R.velocita * 60, stretta = false, orario = !I.q.noto || !E.q.noto, nota = '';
    var lento = gg === 0 && I.lento; if (gg === 0 && I.soloDopo) return no('regola');
    if (gg === 0 && I.q.noto) {
        if (I.q.min >= 13 * 60) return no('orario');
        if (I.q.min > 8 * 60 && km > R.kmMattina) return no('km');
    }
    if (gg === 0 && !orario) {
        var ore = I.ore || R.oreScarico, interni = 0; for (var i = 1; i < I.pos.length; i++) interni += linea(I.pos[i - 1], I.pos[i]) * fatt / R.velocita * 60;
        var arrivo = I.q.min + I.pos.length * ore * 60 + interni + viaggio;
        var veloce = I.q.min + I.pos.length * ((I.ore || I.lento) ? ore * 60 : Math.min(MIN_SCARICO_VELOCE, ore * 60)) + interni + viaggio;
        var tardi = arrivo - E.q.min;
        if (tardi > 0) {
            if (tardi > R.ritardo && veloce > E.q.min) return no('orario');
            stretta = true;
            nota = 'con ' + ore + 'h di scarico arrivi alle ' + ora(arrivo) + ', ' + Math.round(tardi) + ' min dopo l\u2019orario';
            if (veloce <= E.q.min) nota += '; puntuale se scarica in ' + Math.max(MIN_SCARICO_VELOCE, Math.floor((ore * 60 * I.pos.length - tardi) / I.pos.length / 5) * 5) + ' min';
        } else nota = 'arrivo previsto alle ' + ora(arrivo);
        if (lento) {   // durata dello scarico incerta: conta il margine, non un orario di arrivo calcolato
            var m = Math.floor((E.q.min - I.q.min - interni - viaggio) / I.pos.length / 15) * 15;
            nota = 'in orario se lo scarico dura al massimo ' + (m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + m % 60 + ' min' : '') : m + ' min') + (I.pos.length > 1 ? ' per tappa' : '');
        }
    }
    var stesso = !!porto(I.o.port) && porto(I.o.port) === porto(E.o.port);
    return { I: I, E: E, gg: gg, km: km, stretta: stretta, orario: orario, nota: nota, stesso: stesso, risp: risp, perc: perc, vero: vero, reale: reale || aria < 1, lento: lento, basso: basso,
             val: (risp || 0) - (stretta ? PESO_STRETTA : 0) - (orario ? PESO_ORARIO : 0) };
}

// \u2500\u2500 Ordine: prima chi fa risparmiare piu' km; tra proposte con risparmio simile, il ricarico piu' vicino \u2500\u2500
// Gli scarichi lenti con ricarico in giornata restano in fondo.
function meglio(a, b) { if (a.lento !== b.lento) return !a.lento; return Math.abs(a.val - b.val) >= R.simile ? a.val > b.val : a.km < b.km; }
function ordina(lista) {
    var fatto = [];
    [false, true].forEach(function (lento) {
        var resto = lista.filter(function (p) { return p.lento === lento; }), da = fatto.length;
        while (resto.length) {
            var top = Math.max.apply(null, resto.map(function (p) { return p.val; })), scelta = null;
            resto.forEach(function (p) {
                if (p.val !== top && top - p.val >= R.simile) return;
                if (!scelta || p.km < scelta.km || (p.km === scelta.km && (p.val > scelta.val || (p.val === scelta.val && (p.gg < scelta.gg || (p.gg === scelta.gg && p.E.q.min < scelta.E.q.min)))))) scelta = p;
            });
            resto.splice(resto.indexOf(scelta), 1); fatto.push(scelta);
        }
        // Costo per la combinazione migliore: chi sta prima in lista non vale mai meno di chi sta dopo
        for (var i = fatto.length - 1, m = -Infinity; i >= da; i--) { m = Math.max(m, fatto[i].val); fatto[i].peso = 3000 - m + (i - da) * 0.01 + (lento ? 3000 : 0); }
    });
    return fatto;
}

// Le 3 proposte: stesso porto, poi altri porti; quelle a risparmio basso riempiono i posti liberi
function scegliTre(v) {
    var buone = v.filter(function (p) { return !p.basso; }), basse = v.filter(function (p) { return p.basso; });
    var si = function (p) { return p.stesso; }, noP = function (p) { return !p.stesso; };
    var st = ordina(buone.filter(si)), al = ordina(buone.filter(noP)), prop = st.slice(0, 3);
    if (prop.length === 3) { if (al.length && meglio(al[0], prop[2])) prop[2] = al[0]; /* altro porto al terzo posto, se fa risparmiare di piu' */ }
    else prop = prop.concat(al.slice(0, 3 - prop.length));
    if (prop.length < 3 && basse.length) {
        var b = ordina(basse.filter(si)).concat(ordina(basse.filter(noP)));
        b.forEach(function (p) { p.peso += 10000; }); prop = prop.concat(b.slice(0, 3 - prop.length));
    }
    return prop;
}

// \u2500\u2500 Weekend ad Arezzo: scarico prima del weekend > sosta ad Arezzo > carico il primo giorno lavorativo \u2500\u2500
// Contano solo i km: orari di arrivo, partenza e carico li valuta Vittorio.
function dopoWeekend(d) {   // primo giorno lavorativo dopo d, solo se in mezzo c'e' una domenica
    var k = 1, dom = false, g = function (n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); };
    while (nonLavorativo(g(k))) { if (g(k).getDay() === 0) dom = true; k++; }
    return dom && !nonLavorativo(d) ? g(k) : null;
}
function tratto(a, b, fatt, muto) {
    var aria = linea(a, b), k = chiave(a, b), reale = STRADA[k] >= 0;
    if (!reale && STRADA[k] === undefined && aria >= 1 && !muto) daChiedere[k] = 1;
    return { km: reale ? STRADA[k] : Math.round(aria * fatt), reale: reale || aria < 1 };
}
function valutaWeekend(I, E, fatt, base, lunedi, muto) {
    if (I.o.carrier !== E.o.carrier || !compat(I.o.cont, E.o.cont) || E.q.giorno.getTime() !== lunedi.getTime()) return null;
    var ult = I.pos[I.pos.length - 1], pri = E.pos[0], ultE = E.pos[E.pos.length - 1];
    var i1 = andataRitorno(I.o.port, I.pos[0], fatt), i2 = andataRitorno(I.o.port, ult, fatt), e1 = andataRitorno(E.o.port, pri, fatt), e2 = andataRitorno(E.o.port, ultE, fatt);
    if (!i1 || !i2 || !e1 || !e2) return null;
    if ((i2.km + e1.km) / 2 <= linea(ult, base) + linea(base, pri)) return null;   // neanche in linea d'aria fa risparmiare
    var a = tratto(ult, base, fatt, muto), b = tratto(base, pri, fatt, muto);
    var risp = Math.round((i2.km + e1.km) / 2 - a.km - b.km); if (risp <= 0) return null;
    var due2 = (i1.km + i2.km + e1.km + e2.km) / 2 + (tratti(I.pos) + tratti(E.pos)) * fatt, perc = Math.round(risp / due2 * 100);
    var orarioNo = !I.q.noto || !E.q.noto, stesso = !!porto(I.o.port) && porto(I.o.port) === porto(E.o.port);
    return { I: I, E: E, gg: 1, wk: { a: a, b: b }, km: a.km + b.km, stretta: false, orario: orarioNo, nota: '', stesso: stesso, risp: risp, perc: perc,
             vero: i1.vero && i2.vero && e1.vero && e2.vero, reale: a.reale && b.reale, lento: false, basso: perc < R.risparmio, val: risp };
}
function arezzo() { return (perNome.AREZZO || []).find(function (x) { return x.pv === 'AR'; }); }
function weekend(imp, perI, fatt, nasc) {
    var base = arezzo(), l = [];
    if (base) imp.forEach(function (I) {
        var lun = dopoWeekend(I.q.giorno); if (!lun) return;
        var prop = scegliTre(perI(I).map(function (e) { return nasc[I.h + '-' + e.h] ? null : valutaWeekend(I, e, fatt, base, lun); }).filter(Boolean));
        if (prop.length) l.push({ I: I, prop: prop, perche: {}, wk: true });
    });
    return l;
}

// \u2500\u2500 Combinazione migliore: piu' riutilizzi possibile, poi stesso porto, poi piu' km risparmiati \u2500\u2500
function combina(gruppi, massimo) {
    var nodi = 2, archi = [], adj = [[], []], idE = new Map();
    function nodo() { adj.push([]); return nodi++; }
    function arco(a, b, cap, costo, p) { adj[a].push(archi.length); archi.push({ a: a, b: b, cap: cap, c: costo, p: p }); adj[b].push(archi.length); archi.push({ a: b, b: a, cap: 0, c: -costo }); }
    gruppi.forEach(function (g) {
        if (!g.prop.length) return;
        var ni = nodo(); arco(0, ni, g.I.tutti.length, 0);
        g.prop.forEach(function (p) {
            if (!idE.has(p.E)) { var ne = nodo(); idE.set(p.E, ne); arco(ne, 1, p.E.tutti.length, 0); }
            arco(ni, idE.get(p.E), 99, p.peso + (p.stesso ? 0 : 3000), p);
        });
    });
    for (var giri = 0; massimo === undefined || giri < massimo; giri++) {
        var d = new Array(nodi).fill(Infinity), pre = new Array(nodi).fill(-1), coda = [0], dentro = new Array(nodi).fill(false); d[0] = 0;
        while (coda.length) {
            var u = coda.shift(); dentro[u] = false;
            adj[u].forEach(function (e) { var x = archi[e]; if (x.cap > 0 && d[u] + x.c < d[x.b] - 1e-6) { d[x.b] = d[u] + x.c; pre[x.b] = e; if (!dentro[x.b]) { dentro[x.b] = true; coda.push(x.b); } } });
        }
        if (d[1] === Infinity) break;
        for (var v = 1; v !== 0; v = archi[pre[v]].a) { archi[pre[v]].cap--; archi[pre[v] ^ 1].cap++; }
    }
    var tot = 0;
    archi.forEach(function (x, i) { if (x.p) { x.p.scelti = archi[i ^ 1].cap; tot += x.p.scelti; } });
    return tot;
}

function chiaveVoce(o) { return [o.carrier, o.cont, norm(o.address), norm(o.place), o.delivery, porto(o.port)].join('|'); }
function creaVoce(o, q, pos, mie) {
    var ha = function (a) { return mie.some(function (x) { return x.azione === a; }); };
    return { h: sigillo(chiaveVoce(o)), o: o, q: q, pos: pos, tutti: [o], lento: ha('preferisci'), soloDopo: ha('solo'), ore: mie.reduce(function (a, x) { return x.azione === 'ore' ? Math.max(a, +x.ore || 0) : a; }, 0) };
}

// \u2500\u2500 Ricerca: tutte le parole devono esserci, in localita', ditta, cliente, container, LEF o compagnia \u2500\u2500
function trovato(x, parole) {
    return x.tutti.some(function (o) { var t = ' ' + norm([o.address, o.place, o.branch, o.contNr, o.id, o.reqBranch, o.carrier].concat(x.pos.map(function (p) { return p.nome; })).join(' ')); return parole.every(function (w) { return t.indexOf(' ' + w) >= 0; }); });
}

// \u2500\u2500 Scheda Migliora: riutilizzi gia' a programma che un viaggio libero renderebbe piu' convenienti \u2500\u2500
function risparmioAttuale(I, E, tappa, fatt) {
    var ult = I.pos[I.pos.length - 1], pri = E.pos[0], i2 = andataRitorno(I.o.port, ult, fatt), e1 = andataRitorno(E.o.port, pri, fatt); if (!i2 || !e1) return null;
    var lun = dopoWeekend(I.q.giorno), via = tappa ? posPorto(tappa) : (lun && lun.getTime() === E.q.giorno.getTime() ? arezzo() : null);
    if (tappa && !via) return null;
    var km = via ? tratto(ult, via, fatt).km + tratto(via, pri, fatt).km : tratto(ult, pri, fatt).km;
    return { km: km, risp: Math.round((i2.km + e1.km) / 2 - km), via: via ? (tappa || 'Arezzo') : '' };
}
var CORRETTI = ['carrier', 'cont', 'contNr', 'address', 'delivery', 'port', 'branch'];
function migliorabili(coppie, ordini, reg, impL, expL, fatt, nasc, primo, presi) {
    var perSid = {}, base = arezzo(), l = [], viste = 0; ordini.forEach(function (o) { if (!o.missing) perSid[sid(o)] = o; });
    // Valgono i dati del riutilizzo, che possono essere stati corretti a mano; dal gestionale solo ditta, LDV, ADR e simili
    function voce(r) {
        var vivo = r && perSid[sid(r)]; if (!vivo) return null;
        var o = Object.assign({}, vivo); CORRETTI.forEach(function (k) { if (r[k]) o[k] = r[k]; }); if (r.rif) o.rif = r.rif;
        var q = quando(o.delivery), st = tappe(o.address), pos = st.map(trova); return q && st.length && pos.every(Boolean) ? creaVoce(o, q, pos, regolePer(o, reg)) : null;
    }
    function prova(I, E) {   // regole normali oppure, se la coppia attraversa un weekend, via Arezzo
        if (nasc[I.h + '-' + E.h]) return null;
        var p = valuta(I, E, fatt, true), lun = !p && base && dopoWeekend(I.q.giorno);
        if (lun) { p = valutaWeekend(I, E, fatt, base, lun, true); if (p && p.basso) p = null; }
        return p && !p.lento && !p.stretta ? p : null;
    }
    coppie.forEach(function (c) {
        var I = voce(c.imp), E = voce(c.exp); if (!I || !E || E.q.giorno < primo) return;
        var ora0 = risparmioAttuale(I, E, c.tappa, fatt); if (!ora0) return; viste++;
        var alt = [];
        expL.forEach(function (e) { var p = prova(I, e); if (p) { p.cambia = 'exp'; alt.push(p); } });
        impL.forEach(function (i) { var p = prova(i, E); if (p) { p.cambia = 'imp'; alt.push(p); } });
        alt = alt.filter(function (p) { p.guad = p.risp - ora0.risp; return p.guad >= R.simile; }).sort(function (a, b) { return b.guad - a.guad || a.km - b.km; }).slice(0, 3);
        alt.forEach(function (p) {
            if (!p.wk && !p.reale) { var k = chiave(p.I.pos[p.I.pos.length - 1], p.E.pos[0]); if (STRADA[k] === undefined) daChiedere[k] = 1; }
            p.anche = presi.get(p.cambia === 'exp' ? p.E : p.I) || []; p.scelti = 0; p.rivali = [];
        });
        if (alt.length) l.push({ I: I, E: E, ora: ora0, prop: alt, perche: {} });
    });
    l.sort(function (a, b) { return a.E.q.giorno - b.E.q.giorno || b.prop[0].guad - a.prop[0].guad; });
    l.forEach(function (g, i) { g.n = 'M' + (i + 1); g.prop.forEach(function (p, j) { p.sigla = g.n + 'ABC'.charAt(j); }); });
    return { l: l, viste: viste };
}

// \u2500\u2500 Calcolo completo \u2500\u2500
function calcola() {
    var adesso = new Date(), primo = primoGiorno();
    var ordini = leggi('tcp_mon_orders'), abb = {}, annullate = {};
    leggi('tcp_mon_pairs').forEach(function (p) { if (p.imp) abb[sid(p.imp)] = 1; if (p.exp) abb[sid(p.exp)] = 1; });
    leggi('tcp_removed_pairs').forEach(function (r) { annullate[r.key || r] = 1; });
    var sc = { abbinati: 0, spariti: 0, rt: 0, passati: 0, senzaData: 0, regole: 0 }, reg = regole(), ignote = [], imp = new Map(), exp = new Map();
    ordini.forEach(function (o) {
        var t = String(o.traffic || '').toLowerCase(); if (t !== 'import' && t !== 'export') return;
        if (abb[sid(o)]) { sc.abbinati++; return; }
        if (o.missing) { sc.spariti++; return; }
        if (String(o.reqTruck || '').trim()) { sc.rt++; return; }
        var q = quando(o.delivery); if (!q) { sc.senzaData++; return; }
        var gg = giorniTra(primo, q.giorno);   // lo scarico puo' essere al massimo il giorno prima del primo ricarico
        if (gg < (t === 'import' ? -1 : 0)) { sc.passati++; return; }
        var st = tappe(o.address), pos = st.map(trova);
        if (!st.length || pos.some(function (x) { return !x; })) { ignote.push(o); return; }
        var mie = regolePer(o, reg), ha = function (a) { return mie.some(function (x) { return x.azione === a; }); };
        if (ha(t === 'import' ? 'maiI' : 'maiE')) { sc.regole++; return; }
        var m = t === 'import' ? imp : exp;
        // Viaggi identici (stessa pratica con piu' container) diventano un'unica voce
        var k = chiaveVoce(o) + '|' + (o.adr ? 1 : 0) + '|' + (o.ldv ? 1 : 0);
        if (m.has(k)) { if (!m.get(k).tutti.some(function (x) { return sid(x) === sid(o); })) m.get(k).tutti.push(o); } else m.set(k, creaVoce(o, q, pos, mie));
    });
    var nasc = {}; ignorate().forEach(function (x) { nasc[x.k] = 1; });
    imp.forEach(function (x) { x.nuovo = eNuovo(x); }); exp.forEach(function (x) { x.nuovo = eNuovo(x); });
    var firme = Array.from(imp.values()).concat(Array.from(exp.values())).map(function (x) { return firma(x) + '.' + x.tutti.length; }).join(',');
    var tar = tara(), E = Array.from(exp.values()), portiE = E.map(function (e) { return porto(e.o.port); }).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort();
    var tuttiE = E, parole = norm(filtro.cerca).split(' ').filter(Boolean);
    if (filtro.imbarco.length) E = E.filter(function (e) { return filtro.imbarco.indexOf(porto(e.o.port)) >= 0; });
    // Cercando: se la parola e' nell'import si vedono tutti i suoi ricarichi, altrimenti solo gli export trovati
    var Etrov = parole.length ? E.filter(function (e) { return trovato(e, parole); }) : E;
    function perI(I) { I.trovato = !parole.length || trovato(I, parole); return I.trovato ? E : Etrov; }
    function completa(I, prop) {
        prop.forEach(function (p) {
            p.nuova = I.nuovo || p.E.nuovo;
            p.annullata = I.tutti.some(function (i) { return p.E.tutti.some(function (e) { return annullate[(i.contNr || i.id) + '|' + (e.contNr || e.id)]; }); });
        });
    }
    function numera(lista, lettera) {
        var usi = new Map();
        lista.forEach(function (g, i) { g.n = lettera + (i + 1); g.prop.forEach(function (p, j) { p.sigla = g.n + 'ABC'.charAt(j); if (!usi.has(p.E)) usi.set(p.E, []); usi.get(p.E).push(p); }); });
        lista.forEach(function (g) { g.prop.forEach(function (p) { p.rivali = usi.get(p.E).filter(function (x) { return x !== p; }); }); });
    }
    var gruppi = Array.from(imp.values()).map(function (I) {
        var perche = {}, v = perI(I).map(function (e) { if (nasc[I.h + '-' + e.h]) { if (valuta(I, e, tar.fattore)) perche.ignorata = (perche.ignorata || 0) + e.tutti.length; return null; }
            var p = valuta(I, e, tar.fattore); if (!p && scarto) perche[scarto] = (perche[scarto] || 0) + e.tutti.length; return p; }).filter(Boolean);
        var prop = scegliTre(v);
        completa(I, prop);
        return { I: I, prop: prop, possibili: v.length, perche: perche };
    }).sort(function (a, b) { return a.I.q.giorno - b.I.q.giorno || a.I.q.min - b.I.q.min || String(a.I.o.carrier).localeCompare(b.I.o.carrier); });
    var tot = combina(gruppi); numera(gruppi, '');
    var wk = weekend(Array.from(imp.values()), perI, tar.fattore, nasc), totWk = combina(wk, Math.floor(R.autisti)), somma = function (g) { return g.prop.reduce(function (t, p) { return t + p.scelti * p.risp; }, 0); };
    wk.sort(function (a, b) { return a.I.q.giorno - b.I.q.giorno || somma(b) - somma(a) || b.prop[0].risp - a.prop[0].risp; });
    wk.forEach(function (g) { completa(g.I, g.prop); }); numera(wk, 'W');
    // Gli stessi viaggi possono essere gia' consigliati nell'elenco normale
    var presi = new Map(); gruppi.forEach(function (g) { g.prop.forEach(function (p) { if (p.scelti) [p.I, p.E].forEach(function (x) { if (!presi.has(x)) presi.set(x, []); presi.get(x).push(p.sigla); }); }); });
    wk.forEach(function (g) { g.prop.forEach(function (p) { p.anche = (presi.get(p.I) || []).concat(presi.get(p.E) || []).filter(function (x, i, a) { return a.indexOf(x) === i; }); }); });
    var mig = migliorabili(leggi('tcp_mon_pairs'), ordini, reg, Array.from(imp.values()), tuttiE, tar.fattore, nasc, primo, presi);
    return { mig: mig.l, migViste: mig.viste, gruppi: gruppi, wk: wk, totWk: totWk, rispWk: wk.reduce(function (t, g) { return t + somma(g); }, 0), tutti: gruppi.concat(wk, mig.l), tar: tar, sc: sc, ignote: ignote, tot: tot, portiE: portiE, nExp: E.reduce(function (s, e) { return s + e.tutti.length; }, 0),
             nImp: gruppi.reduce(function (s, g) { return s + g.I.tutti.length; }, 0), ordini: ordini.length, alle: adesso, primo: primo, firme: firme, nuove: gruppi.reduce(function (s, g) { return s + g.prop.filter(function (p) { return p.nuova; }).length; }, 0) };
}

// \u2500\u2500 Disegno \u2500\u2500
var CSS = '.tcp-sug{font-size:12px;color:#002856}.tcp-sug .bar{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;background:#f8fbff;border:1px solid #bdf3fc;border-radius:6px;padding:8px 12px;margin-bottom:10px}'
+ '.tcp-sug label{font-size:11px;display:inline-flex;align-items:center;gap:4px}.tcp-sug input[type=number]{width:56px}.tcp-sug input[type=number],.tcp-sug select{border:1px solid #aac4e0;border-radius:4px;padding:3px 5px;font-size:11px;color:#002856;background:white}'
+ '.tcp-sug button{background:#002856;color:white;border:none;border-radius:4px;padding:5px 12px;cursor:pointer;font-size:11px;font-weight:bold}.tcp-sug .g{display:flex;gap:10px;background:white;border:1px solid #c8d8f0;border-radius:6px;padding:8px 10px;margin-bottom:8px;align-items:stretch}'
+ '.tcp-sug .i{flex:0 0 250px;line-height:1.55}.tcp-sug .pp{flex:1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.tcp-sug .p{border:1px solid #c8d8f0;border-radius:5px;padding:6px 9px;line-height:1.55;background:#fbfdff}.tcp-sug .p.st{border:2px solid #27ae60;background:#f3fcf5}'
+ '.tcp-sug .b{display:inline-block;border-radius:3px;padding:1px 6px;font-size:10px;font-weight:bold;margin:1px 4px 1px 0;white-space:nowrap}.tcp-sug .ok{background:#d4f5d4;color:#1a5c1a}.tcp-sug .wr{background:#ffe9b8;color:#6b4a00}.tcp-sug .al{background:#e4e9f2;color:#33475f}.tcp-sug .rd{background:#fbdcd8;color:#8b1a1a}'
+ '.tcp-sug .po{display:inline-block;background:#002856;color:#bdf3fc;border-radius:3px;padding:0 6px;font-size:10px;font-weight:bold;white-space:nowrap}.tcp-sug button.ch{background:white;color:#002856;border:1px solid #aac4e0;padding:3px 10px}.tcp-sug button.ch[aria-pressed=true]{background:#002856;color:white;border-color:#002856}.tcp-sug .gr{display:inline-flex;align-items:center;gap:4px;font-size:11px}.tcp-sug .di{font-weight:bold;color:#1a65b8;font-size:11px;line-height:1.35;margin:1px 0 2px;overflow:hidden;display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;cursor:help}.tcp-sug .dt{font-size:14px;font-weight:bold}.tcp-sug .p{display:flex;flex-direction:column;align-items:flex-start}.tcp-sug .p>*{max-width:100%}.tcp-sug .p .vai{margin-top:auto;background:#27ae60}.tcp-sug .sc{display:flex;flex-direction:column;gap:2px;margin:4px 0;padding:4px 7px;background:#eef4fc;border-radius:4px;font-size:11px}.tcp-sug .lk{background:none;color:#1a65b8;border:none;padding:0;text-decoration:underline;font-weight:normal}.tcp-sug .rg{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:4px 0}.tcp-sug input[type=text]{border:1px solid #aac4e0;border-radius:4px;padding:4px 7px;font-size:11px;width:260px;color:#002856}.tcp-sug .bar details{margin:0;width:100%}.tcp-sug #sug-stato{font-weight:bold;color:#1a5c1a}.tcp-sug .nw{background:#c0392b;color:white}.tcp-sug .s{color:#556;font-size:11px}.tcp-sug .n{background:#002856;color:white;border-radius:3px;padding:1px 6px;font-weight:bold;font-size:11px}.tcp-sug h3{font-size:13px;border-bottom:1px solid #bdf3fc;padding:6px 0 4px;margin:14px 0 8px}.tcp-sug details{margin-top:12px;font-size:11px;line-height:1.6}.tcp-sug summary{cursor:pointer;font-weight:bold}'
+ '@media(max-width:1000px){.tcp-sug .g{flex-direction:column}.tcp-sug .i{flex-basis:auto}}';

function bag(c, t, tip) { return '<span class="b ' + c + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + esc(t) + '</span>'; }
function luoghi(x) { return x.pos.map(titolo).join(' + '); }
function orario(q) { return q.noto ? ora(q.min) : 'orario da confermare'; }
function avvisi(x) {
    var h = ''; if (x.o.adr) h += bag('rd', 'ADR'); if (x.o.ldv) h += bag('wr', 'LDV emessa');
    if (x.pos.length > 1) h += bag('wr', 'controlla tappe', 'L\u2019ordine delle tappe nel gestionale pu\u00f2 essere sbagliato');
    if (x.pos.some(function (p) { return p.vera; })) h += bag('al', 'km da Cerasolo', 'San Marino non \u00e8 nelle tabelle: uso Cerasolo (RN)');
    if (x.pos.some(function (p) { return p.daCap; })) h += bag('wr', 'posizione dal CAP', 'Localit\u00e0 non trovata per nome: uso il centro del CAP'); return h;
}
function rif(x, campo) { var l = x.tutti.map(function (o) { return o[campo]; }).filter(Boolean).filter(function (v, i, a) { return a.indexOf(v) === i; }); return l.slice(0, 4).join(', ') + (l.length > 4 ? ' +' + (l.length - 4) : ''); }
function molt(x) { return x.tutti.length > 1 ? ' <b>\u00d7' + x.tutti.length + '</b>' : ''; }

// Voci raggruppate: una riga selezionabile per ogni container
var scelte = {};
function scelto(chiave, x) { var l = x.tutti, v = scelte[chiave]; return l.find(function (o) { return sid(o) === v; }) || l[0]; }
function elenco(chiave, x) {
    if (x.tutti.length < 2) return '';
    var a = scelto(chiave, x);
    return '<div class="sc">' + x.tutti.map(function (o) {
        return '<label><input type="radio" name="sug-' + chiave + '" data-s="' + chiave + '" value="' + esc(sid(o)) + '"' + (o === a ? ' checked' : '') + '> ' + esc([o.contNr, o.id !== o.contNr ? o.id : '', o.reqBranch].filter(Boolean).join(' \u00b7 ')) + '</label>';
    }).join('') + '</div>';
}
function carta(p) {
    var h = '<div class="p' + (p.scelti ? ' st' : '') + '"><div><span class="n">' + p.sigla + '</span> <b>' + esc(luoghi(p.E)) + '</b>' + molt(p.E) + ' <span class="po">imbarco ' + esc(porto(p.E.o.port) || '?') + '</span></div>' + dittaHtml(p.E);
    h += '<div><span class="dt">' + gma(p.E.q.giorno) + ' \u00b7 ' + orario(p.E.q) + '</span> <span class="s">(' + (p.wk ? 'dopo il weekend' : p.gg ? 'giorno dopo' : 'stesso giorno') + ')</span> \u00b7 ' + esc(p.E.o.cont) + '</div>';
    var kmT = function (x) { return '<b>' + (x.reale ? '' : '~') + x.km + ' km</b>'; };
    h += '<div>' + (p.wk ? kmT(p.wk.a) + ' fino ad Arezzo + ' + kmT(p.wk.b) + ' al carico' : (p.km < 5 ? '<b>stessa zona</b>' : kmT(p)) + ' tra scarico e carico') + (p.risp === null ? '' : ' \u00b7 <span title="Rispetto a due viaggi separati di andata e ritorno dai porti' + (p.vero ? ', con i km del tariffario' : ', con km in parte stimati') + '"><b>risparmio ~' + p.risp + ' km</b> (' + p.perc + '%)</span>') + '</div><div>';
    if (p.nuova) h += bag('nw', 'nuova', (p.E.nuovo ? 'Export' : 'Import') + ' arrivato o modificato dopo l\u2019ultima volta che hai aperto la scheda');
    if (p.scelti) h += bag('ok', '\u2605 consigliata' + (p.scelti > 1 ? ' \u00d7' + p.scelti : ''), 'Fa parte della combinazione con pi\u00f9 riutilizzi e pi\u00f9 km risparmiati');
    h += p.stesso ? bag('ok', 'stesso porto') : bag('al', 'altro porto');
    if (p.basso) h += bag('wr', 'risparmio basso', 'Sotto il ' + R.risparmio + '%' + (p.wk ? '' : ': lo vedi perch\u00e9 stai cercando qualcosa di preciso'));
    if (p.lento) h += bag('rd', 'in giornata: rischio ritardo', 'L\u2019import ha lo scarico lento: di solito il ricarico va al giorno dopo');
    if (p.stretta) h += bag('wr', 'stretta', p.nota); if (p.orario) h += bag('wr', 'orario da confermare');
    if (p.annullata) h += bag('rd', 'gi\u00e0 annullata in passato'); h += avvisi(p.E) + '</div>';
    if (p.nota) h += '<div class="s">' + esc(p.nota.charAt(0).toUpperCase() + p.nota.slice(1)) + '</div>';
    if (p.anche && p.anche.length) h += '<div class="s">Viaggi gi\u00e0 consigliati in ' + p.anche.join(', ') + '</div>';
    if (p.rivali.length) { var m = p.rivali.filter(function (x) { return x.scelti; }).map(function (x) { return x.sigla; });
        h += '<div class="s">Conteso con ' + p.rivali.map(function (x) { return x.sigla; }).join(', ') + (!p.scelti && m.length ? ' \u2014 conviene di pi\u00f9 a ' + m.join(', ') : '') + '</div>'; }
    h += elenco(p.sigla, p.E) || '<div class="s">' + esc(rif(p.E, 'reqBranch')) + '</div>';
    return h + '<button class="vai" data-vai="' + p.sigla + '">Seleziona in Nuovi Viaggi</button><div style="margin-top:4px"><button class="lk" data-rege="' + p.sigla + '">+ regola extra</button> \u00b7 <button class="lk" data-ign="' + p.sigla + '" title="Nasconde solo questa coppia, su questo computer">ignora</button></div></div>';
}
// Porta in Nuovi Viaggi con import ed export gia' selezionati: da li' si spunta il gestionale e si abbina
function seleziona(I, E) {
    var ci = document.getElementById('chk-' + sid(I)), ce = document.getElementById('chk-' + sid(E));
    if (!ci || !ce) { stato('Viaggio non presente in Nuovi Viaggi: rifai Esegui Scansione'); return false; }
    showTab('viaggi'); doDeselect();
    ci.checked = true; handleCheck(I.id, I.traffic);
    ce.checked = true; handleCheck(E.id, E.traffic);
    var el = ci; while ((el = el.parentElement)) if (el.scrollTop) el.scrollTop = 0;
    return true;
}
function vai(sigla) {
    var p = null, g = ultimo.tutti.find(function (x) { p = x.prop.find(function (y) { return y.sigla === sigla; }); return p; }); if (!p) return;
    var I = scelto('i' + g.n, g.I), E = scelto(sigla, p.E), abb = {};
    leggi('tcp_mon_pairs').forEach(function (x) { if (x.imp) abb[sid(x.imp)] = 1; if (x.exp) abb[sid(x.exp)] = 1; });
    if (p.E.q.giorno < primoGiorno()) { aggiorna(); stato('Il programma di quel giorno \u00e8 chiuso: suggerimenti ricalcolati'); return; }
    if (abb[sid(I)] || abb[sid(E)]) { stato('Uno dei due viaggi \u00e8 gi\u00e0 stato abbinato: ricalcola i suggerimenti'); return; }
    seleziona(I, E);
}
function stato(t) { var e = document.getElementById('sug-stato'); if (e) e.textContent = t; }
function descrivi(x) {
    var a = x.azione === 'ore' ? x.ore + ' ore di scarico' : AZIONI[x.azione];
    return (x.ditta ? '<b>' + esc(x.ditta) + '</b>' + (x.loc ? ' a <b>' + esc(x.loc) + '</b>' : ' in tutte le localit\u00e0') : 'Tutte le ditte di <b>' + esc(x.loc) + '</b>') + ' \u2192 ' + esc(a);
}
function pannelloRegole() {
    var l = regole(), ord = leggi('tcp_mon_orders').filter(function (o) { return !o.missing; });
    return '<div class="bar"><details data-d="regole"' + (regoleAperte ? ' open' : '') + '><summary>Regole extra (' + l.length + ')</summary>'
        + l.map(function (x) {
            var n = ord.filter(function (o) { return vale(x, o); }).length;
            return '<div class="rg">' + descrivi(x) + ' <span class="s">(' + (n === 1 ? '1 viaggio in lista' : n + ' viaggi in lista') + ')</span> <button class="lk" data-mod="' + esc(x.id) + '">modifica</button> <button class="lk" data-del="' + esc(x.id) + '">rimuovi</button></div>'; }).join('')
        + '<div class="rg" id="sug-form"><b>' + (inModifica ? 'Modifica regola' : 'Nuova regola') + '</b><label>Ditta <input type="text" id="sug-rd" value="' + esc(bozza.ditta) + '"></label>'
        + '<label>Localit\u00e0 <input type="text" id="sug-rl" style="width:170px" value="' + esc(bozza.loc) + '"></label>'
        + '<select id="sug-ra" aria-label="Cosa fare">' + Object.keys(AZIONI).map(function (k) { return '<option value="' + k + '"' + (k === bozza.azione ? ' selected' : '') + '>' + AZIONI[k] + '</option>'; }).join('') + '</select>'
        + '<label id="sug-ro"' + (bozza.azione === 'ore' ? '' : ' style="display:none"') + '>ore <input type="number" id="sug-rh" min="0.5" step="0.5" value="' + esc(bozza.ore || 4) + '"></label><button data-a="addr">' + (inModifica ? 'Salva modifica' : 'Aggiungi regola') + '</button>'
        + (inModifica || bozza.ditta || bozza.loc ? '<button class="lk" data-a="annr">annulla</button>' : '') + '</div>'
        + '<div class="s">Basta una parte del nome della ditta. Se lasci vuota la ditta, la regola vale per tutte le ditte della localit\u00e0.</div></details></div>';
}
function apriForm(b, id) {
    bozza = Object.assign({}, VUOTA, b); inModifica = id || null; regoleAperte = true; disegna();
    var e = document.getElementById('sug-rd'); document.getElementById('sug-form').scrollIntoView({ block: 'center' }); e.focus(); e.select();
}
function dittaHtml(x) {
    var d = String(x.o.place || '').replace(/\s+/g, ' ').trim(); if (!d) return '';
    return '<div class="di" title="' + esc(d + (x.o.branch ? ' \u2014 cliente: ' + x.o.branch : '')) + '">' + esc(d) + '</div>';
}
function aggiungiRegola() {
    var v = function (i) { return document.getElementById(i).value.trim(); };
    bozza = { ditta: v('sug-rd'), loc: v('sug-rl'), azione: v('sug-ra'), ore: parseFloat(v('sug-rh')) || 0 };
    if (parti(bozza.ditta + ',' + bozza.loc).join('').length < 3) { stato('Scrivi la ditta o la localit\u00e0 della regola'); return; }
    if (bozza.azione === 'ore' && !(bozza.ore > 0)) { stato('Indica le ore di scarico'); return; }
    var l = regole(), n = { id: inModifica || 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ditta: bozza.ditta, loc: bozza.loc, azione: bozza.azione, at: new Date().toISOString() };
    if (n.azione === 'ore') n.ore = bozza.ore;
    var i = l.findIndex(function (x) { return x.id === n.id; }), testo = i >= 0 ? 'Regola modificata' : 'Regola aggiunta';
    if (i >= 0) l[i] = n; else l.push(n);
    try { salvaRegole(l); } catch (e) { stato('Regola non salvata: spazio del browser esaurito'); return; }
    bozza = Object.assign({}, VUOTA); inModifica = null; regoleAperte = true; aggiorna(); stato(testo); condividiRegole();
}

var MOTIVI = { km: 'troppo lontani', risparmio: 'non convenienti', pomeriggio: 'al pomeriggio del giorno dopo', orario: 'orario incompatibile', regola: 'esclusi da regola extra', ignorata: 'ignorati da te' };
function spiega(g) {
    var dove = filtro.imbarco.length ? ' con imbarco ' + filtro.imbarco.join(', ') : '', l = Object.keys(MOTIVI).filter(function (k) { return g.perche[k]; });
    if (!l.length) return 'Nessun export ' + g.I.o.carrier + ' adatto al ' + g.I.o.cont + dove + ' nei giorni utili';
    return 'Nessun ricarico possibile' + dove + '. Export scartati: ' + l.map(function (k) { return g.perche[k] + ' ' + (k === 'risparmio' && filtro.imbarco.length ? 'senza alcun risparmio di km' : MOTIVI[k]); }).join(', ');
}
function visibili(lista) {
    return (lista || ultimo.gruppi).filter(function (g) { return (!filtro.carrier || g.I.o.carrier === filtro.carrier) && (!filtro.sbarco.length || filtro.sbarco.indexOf(porto(g.I.o.port)) >= 0) && (!filtro.dal || iso(g.I.q.giorno) >= filtro.dal) && (!filtro.al || iso(g.I.q.giorno) <= filtro.al) && (!filtro.conProposte || g.prop.length) && (!filtro.cerca || g.I.trovato || g.prop.length) && (!filtro.nuove || g.prop.some(function (p) { return p.nuova; })); });
}
function opz(val, lista, tutte) { return '<option value="">' + tutte + '</option>' + lista.map(function (x) { return '<option' + (x === val ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join(''); }
function iso(d) { return d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate()); }
function opzDate(val, tutte) {
    var g = {}; ultimo.gruppi.forEach(function (x) { g[iso(x.I.q.giorno)] = gma(x.I.q.giorno); });
    if (val && !g[val]) { var p = val.split('-'); g[val] = gma(new Date(+p[0], p[1] - 1, +p[2])); }
    return '<option value="">' + tutte + '</option>' + Object.keys(g).sort().map(function (k) { return '<option value="' + k + '"' + (k === val ? ' selected' : '') + '>' + g[k] + '</option>'; }).join('');
}
function gettoni(nome, campo, porti) {
    filtro[campo].forEach(function (p) { if (porti.indexOf(p) < 0) porti.push(p); });
    return '<span class="gr" role="group" aria-label="' + nome + '">' + nome + ' ' + porti.map(function (p) { return '<button class="ch" data-p="' + campo + '" data-v="' + esc(p) + '" aria-pressed="' + (filtro[campo].indexOf(p) >= 0) + '">' + esc(p) + '</button>'; }).join('') + '</span>';
}
function unici(f) { return ultimo.gruppi.map(f).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort(); }

function rigaImport(g) {
    var o = g.I.o;
    return '<div class="g"><div class="i"><span class="n">' + g.n + '</span> <b>' + esc(luoghi(g.I)) + '</b>' + molt(g.I) + ' <span class="po">sbarco ' + esc(porto(o.port) || '?') + '</span>' + (dittaHtml(g.I) || '<br>') + '<span class="dt">' + gma(g.I.q.giorno) + ' \u00b7 ' + orario(g.I.q) + '</span><br><b>' + esc(o.carrier) + '</b> ' + esc(o.cont) + '<br>' + avvisi(g.I) + (g.I.soloDopo ? bag('rd', 'solo giorno dopo', 'Regola extra') : g.I.lento ? bag('rd', 'scarico lento', 'Regola extra') : '') + (g.I.ore ? bag('rd', g.I.ore + 'h di scarico', 'Regola extra') : '')
                + (elenco('i' + g.n, g.I) || '<div class="s">' + esc(rif(g.I, 'contNr') || rif(g.I, 'reqBranch')) + '</div>')
                + '<button class="lk" data-reg="' + g.n + '">+ regola extra</button></div><div class="pp">' + (g.prop.length ? g.prop.map(carta).join('') : '<span class="s">' + esc(spiega(g)) + '</span>') + '</div></div>';
}
function pannelloWeekend() {
    var u = ultimo, v = visibili(u.wk); if (!u.wk.length) return '';
    return '<div class="bar"><details data-d="weekend"' + (weekendAperto ? ' open' : '') + '><summary>Weekend ad Arezzo: ' + (u.totWk === 1 ? '1 riutilizzo' : u.totWk + ' riutilizzi') + ' con ' + R.autisti + ' autisti, circa ' + u.rispWk.toLocaleString('it-IT') + ' km risparmiati</summary>'
        + '<p class="s" style="margin:6px 0">Scarico prima del weekend, sosta ad Arezzo, carico il primo giorno lavorativo. Contano solo i km: gli orari vanno valutati a parte. Il bordo verde indica i migliori per gli autisti disponibili.</p><div class="rg">'
        + [['autisti', 'Autisti ad Arezzo', 1]].map(campoRegola).join('') + '</div>'
        + (v.length ? v.map(rigaImport).join('') : '<p class="s">Nessuna proposta con questi filtri.</p>') + '</details></div>';
}
var weekendAperto = false;
function schedaViaggio(x, t) {
    return '<div><b>' + t + ': ' + esc(luoghi(x)) + '</b> <span class="po">' + (t === 'Scarico' ? 'sbarco ' : 'imbarco ') + esc(porto(x.o.port) || '?') + '</span></div>' + dittaHtml(x)
        + '<div><span class="dt">' + gma(x.q.giorno) + ' \u00b7 ' + orario(x.q) + '</span></div><div class="s">' + esc([x.o.contNr || x.o.id, x.o.reqBranch].filter(Boolean).join(' \u00b7 ')) + '</div>' + avvisi(x) + (String(x.o.reqTruck || '').trim() ? bag('wr', 'Requested Trucking') : '');
}
function disegnaMigliora() {
    var c = document.getElementById('migliora-content'), u = ultimo; if (!c) return;
    var b = document.querySelector('.tb[data-t="migliora"]'); if (b) b.innerHTML = '&#128257; Migliora' + (u.mig.length ? ' (' + u.mig.length + ')' : '');
    var h = '<div id="tcp-mig" class="tcp-sug"><div class="bar"><b>Riutilizzi a programma migliorabili</b><button data-a="ric" style="background:#27ae60">\u21bb Ricalcola</button><span class="s" role="status" id="mig-stato"></span></div>'
        + '<p>' + (u.mig.length ? '<b>' + u.mig.length + '</b> su ' + u.migViste + ' riutilizzi ancora modificabili' : (u.migViste ? 'Nessuno dei riutilizzi ancora modificabili (' + u.migViste + ')' : 'Nessun riutilizzo ancora modificabile')) + (u.mig.length > 1 ? ' hanno' : ' ha') + ' un\u2019alternativa che fa risparmiare almeno ' + R.simile + ' km in pi\u00f9. Contano solo i carichi da <b>' + gma(u.primo) + '</b> in poi.</p>';
    u.mig.forEach(function (g) {
        h += '<div class="g" style="margin-top:8px"><div class="i"><span class="n">' + g.n + '</span> <b>A programma</b>' + schedaViaggio(g.I, 'Scarico') + '<div style="margin-top:6px"></div>' + schedaViaggio(g.E, 'Carico')
            + '<div style="margin-top:4px">' + esc(g.I.o.carrier) + ' \u00b7 ' + g.ora.km + ' km' + (g.ora.via ? ' via ' + esc(g.ora.via) : '') + ' \u00b7 ' + (g.ora.risp >= 0 ? 'risparmio ~' + g.ora.risp + ' km' : '<b>' + (-g.ora.risp) + ' km in pi\u00f9</b> di due viaggi separati') + '</div></div><div class="pp">'
            + g.prop.map(function (p) {
                var x = p.cambia === 'exp' ? p.E : p.I;
                return '<div class="p"><div><span class="n">' + p.sigla + '</span> <b>' + (p.cambia === 'exp' ? 'Cambia il carico' : 'Cambia lo scarico') + '</b></div>' + schedaViaggio(x, p.cambia === 'exp' ? 'Carico' : 'Scarico')
                    + '<div style="color:#1a5c1a"><b class="dt">+' + p.guad + ' km risparmiati</b></div><div class="s">' + (p.reale ? '' : '~') + p.km + ' km' + (p.wk ? ' via Arezzo' : ' tra scarico e carico') + ', risparmio totale ~' + p.risp + ' km</div><div>' + (p.stesso ? bag('ok', 'stesso porto') : bag('al', 'altro porto')) + (p.orario ? bag('wr', 'orario da confermare') : '') + '</div>'
                    + (p.anche.length ? '<div class="s">Viaggio gi\u00e0 consigliato in Suggeriti: ' + p.anche.join(', ') + '</div>' : '')
                    + '<button class="vai" data-cambia="' + p.sigla + '">Annulla e riabbina</button><div style="margin-top:4px"><button class="lk" data-ign="' + p.sigla + '">ignora</button></div></div>';
            }).join('') + '</div></div>';
    });
    c.innerHTML = h + '</div>';
}
function cambiaRiutilizzo(sigla) {
    var p = null, g = ultimo.mig.find(function (x) { p = x.prop.find(function (y) { return y.sigla === sigla; }); return p; }); if (!p) return;
    var dico = function (t) { var e = document.getElementById('mig-stato'); if (e) e.textContent = t; };
    if (g.E.q.giorno < primoGiorno() || p.E.q.giorno < primoGiorno()) { aggiorna(); dico('Il programma di quel giorno \u00e8 chiuso'); return; }
    var l = leggi('tcp_mon_pairs'), n = l.findIndex(function (x) { return x.imp && x.exp && sid(x.imp) === sid(g.I.o) && sid(x.exp) === sid(g.E.o); });
    var nuovo = p.cambia === 'exp' ? p.E.o : p.I.o, occupato = l.some(function (x) { return (x.imp && sid(x.imp) === sid(nuovo)) || (x.exp && sid(x.exp) === sid(nuovo)); });
    if (n < 0 || occupato) { aggiorna(); dico('I riutilizzi sono cambiati nel frattempo: elenco ricalcolato'); return; }
    if (!document.getElementById('chk-' + sid(g.I.o)) || !document.getElementById('chk-' + sid(g.E.o)) || !document.getElementById('chk-' + sid(nuovo))) { dico('Viaggio non presente in Nuovi Viaggi: rifai Esegui Scansione'); return; }
    var acapo = String.fromCharCode(10);
    if (!confirm('Annullo il riutilizzo a programma:' + acapo + luoghi(g.I) + ' \u2192 ' + luoghi(g.E) + acapo + acapo + 'e seleziono in Nuovi Viaggi:' + acapo + luoghi(p.I) + ' \u2192 ' + luoghi(p.E) + acapo + acapo + 'Per confermare il cambio dovrai cliccare Abbina. Continuo?')) return;
    rmPair(n);
    // Le correzioni fatte sul riutilizzo passano ai viaggi liberi, altrimenti andrebbero perse nel nuovo abbinamento
    var vivi = leggi('tcp_mon_orders');
    [g.I.o, g.E.o].forEach(function (o) {
        var v = vivi.find(function (x) { return sid(x) === sid(o); }), t = document.getElementById('row-' + sid(o)); if (!v) return;
        if (o.rif) v.rif = o.rif;
        CORRETTI.forEach(function (k) {
            if (!o[k] || v[k] === o[k]) return;
            if (window.tcpRifiuta && k !== 'contNr' && k !== 'branch') tcpRifiuta(v, k, v[k]);   // il valore corretto a mano non va riproposto come variazione
            v[k] = o[k];
        });
        if (!t) return;
        t.dataset.carrier = o.carrier; t.dataset.cont = o.cont; t.dataset.delivery = o.delivery; t.dataset.port = (o.port || '').toLowerCase(); t.dataset.address = o.address;
        [[4, o.cont], [6, o.delivery], [7, o.address], [8, o.port]].forEach(function (c) { if (t.cells[c[0]] && t.cells[c[0]].textContent !== c[1]) t.cells[c[0]].textContent = c[1]; });
    });
    so(vivi);
    [g.I.o, g.E.o].forEach(function (o) {   // le righe tornano libere
        var t = document.getElementById('row-' + sid(o)), k = document.getElementById('chk-' + sid(o));
        if (t) { t.style.background = ''; t.dataset.paired = 'false'; } if (k) { k.disabled = false; k.checked = false; }
    });
    seleziona(p.I.o, p.E.o);
}
function campoRegola(x) { return '<label>' + x[1] + ' <input type="number" min="0" step="' + x[2] + '" data-r="' + x[0] + '" value="' + R[x[0]] + '"></label>'; }
function disegna() {
    var c = document.getElementById('suggeriti-content'), u = ultimo, t = u.tar; if (!c) return;
    var h = '<style>' + CSS + '</style><div id="tcp-sug" class="tcp-sug"><div class="bar"><b>Suggeriti</b><span class="s">calcolato alle ' + due(u.alle.getHours()) + ':' + due(u.alle.getMinutes()) + ' sui viaggi dell\u2019ultima scansione</span>'
        + '<button data-a="ric" style="background:#27ae60">\u21bb Ricalcola suggerimenti</button><button data-a="copia">Copia risultato</button><span class="s">' + (KM ? 'km dai porti: ' + esc(KM.fonte) : 'km dai porti: stimati') + '</span><span id="sug-stato" role="status"></span><span id="sug-note" class="s" role="status">' + esc([notaKm, notaReg].filter(Boolean).join(' \u00b7 ')) + '</span></div><div class="bar">'
        + '<label>Cerca <input type="text" id="sug-cerca" style="width:210px" placeholder="citt\u00e0, ditta, container, LEF" value="' + esc(filtro.cerca) + '"></label>'
        + '<label>Compagnia <select data-f="carrier">' + opz(filtro.carrier, unici(function (g) { return g.I.o.carrier; }), 'tutte') + '</select></label>'
        + gettoni('Sbarco', 'sbarco', unici(function (g) { return porto(g.I.o.port); })) + gettoni('Imbarco', 'imbarco', u.portiE.slice())
        + '<label>Scarichi dal <select data-f="dal">' + opzDate(filtro.dal, 'primo') + '</select></label><label>al <select data-f="al">' + opzDate(filtro.al, 'ultimo') + '</select></label>'
        + '<label><input type="checkbox" data-f="conProposte"' + (filtro.conProposte ? ' checked' : '') + '> solo import con proposte</label><label><input type="checkbox" data-f="nuove"' + (filtro.nuove ? ' checked' : '') + '> solo nuove (' + u.nuove + ')</label><button class="ch" data-a="azz">Azzera filtri</button></div><div class="bar"><b style="font-size:11px">Regole</b>'
        + [['kmMax', 'Km max in giornata', 10], ['kmMattina', 'Km max se scarica dopo le 8', 10], ['kmDopo', 'Km max giorno dopo', 10], ['oreScarico', 'Ore di scarico', 0.5], ['velocita', 'Km/h', 5], ['ritardo', 'Ritardo max (min)', 10], ['oraDopo', 'Giorno dopo: carico entro le ore', 1], ['risparmio', 'Risparmio min (%)', 5], ['simile', 'Risparmio simile: prima il pi\u00f9 vicino, entro km', 10], ['chiusura', 'Programma del giorno dopo chiuso dalle ore', 1]].map(campoRegola).join('') + '</div>' + pannelloRegole();
    if (!u.ordini) h += '<p style="padding:20px">Nessun viaggio salvato: fai prima <b>Esegui Scansione</b> dal gestionale.</p>';
    else {
        h += '<p style="margin-bottom:4px"><b>' + u.tot + ' riutilizzi possibili insieme</b>, circa ' + u.gruppi.reduce(function (t, g) { return t + g.prop.reduce(function (a, p) { return a + (p.scelti || 0) * (p.risp || 0); }, 0); }, 0).toLocaleString('it-IT') + ' km risparmiati, su ' + u.nImp + ' import e ' + u.nExp + ' export liberi' + (filtro.imbarco.length ? ' con imbarco ' + esc(filtro.imbarco.join(', ')) : '') + (filtro.cerca ? ' cercando \u201c' + esc(filtro.cerca) + '\u201d' : '') + '. Import mostrati: ' + visibili().length + ' su ' + u.gruppi.length + (filtro.conProposte && u.gruppi.some(function (g) { return !g.prop.length; }) ? ' (' + u.gruppi.filter(function (g) { return !g.prop.length; }).length + ' senza ricarichi possibili: togli la spunta per vederli con il motivo)' : '') + '. Il bordo verde indica la combinazione migliore. Ricarichi a partire da <b>' + gma(u.primo) + '</b>.</p>';
        h += pannelloWeekend();
        var v = visibili(), gPrec = '';
        if (!v.length) h += '<p style="padding:16px 0">' + (filtro.nuove ? 'Nessuna proposta nuova dall\u2019ultima volta che hai aperto la scheda.' : 'Nessun import da mostrare con questi filtri.') + '</p>';
        v.forEach(function (g) {
            var d = gma(g.I.q.giorno); if (d !== gPrec) { h += '<h3>Scarichi di ' + d + '</h3>'; gPrec = d; }
            h += rigaImport(g);
        });
    }
    h += pannelloIgnorate();
    h += '<details><summary>Da dove vengono i km</summary>Porto\u2013localit\u00e0: ' + (KM ? 'tariffario caricato, stima solo se la localit\u00e0 manca' : 'stima') + '. Scarico\u2013carico: km stradali per mezzi pesanti (openrouteservice, dati OpenStreetMap); con il segno ~ sono stimati: linea d\u2019aria \u00d7 ' + t.fattore.toFixed(2).replace('.', ',') + (t.usata ? ', ricavato da ' + t.n + ' tue Tratte. Errore tipico sul giro completo \u00b1' + Math.round(t.errTipico * 100) + '%, nel 90% dei casi entro \u00b1' + Math.round(t.err90 * 100) + '%.' : ' (valore standard: ' + (t.n < 10 ? 'solo ' + t.n + ' Tratte confrontabili' : 'dalle Tratte risulta ' + t.trovato.toFixed(2).replace('.', ',') + ', valore anomalo') + ').') + '</details>';
    h += '<details><summary>Viaggi non considerati</summary>Gi\u00e0 abbinati: ' + u.sc.abbinati + ' \u00b7 Requested Trucking: ' + u.sc.rt + ' \u00b7 spariti dal gestionale: ' + u.sc.spariti + ' \u00b7 programma gi\u00e0 chiuso o data passata: ' + u.sc.passati + ' \u00b7 senza data: ' + u.sc.senzaData + ' \u00b7 esclusi da regole extra: ' + u.sc.regole + '</details>';
    if (u.ignote.length) h += '<details open><summary>Localit\u00e0 estere o non riconosciute: ' + u.ignote.length + '</summary>' + u.ignote.map(function (o) { return esc(o.traffic + ' \u00b7 ' + o.carrier + ' \u00b7 ' + o.delivery + ' \u00b7 ' + o.address); }).join('<br>') + '</details>';
    c.innerHTML = h + '</div>';
    disegnaMigliora(); linguetta(); if (aperta()) segnaVisti();
}

// Testo da incollare in chat: niente clienti, container o pratiche
function testo() {
    var u = ultimo, r = ['SUGGERITI ' + u.alle.toLocaleString('it-IT'), 'regole ' + JSON.stringify(R) + ' filtri ' + JSON.stringify(filtro) + ' fattore ' + u.tar.fattore.toFixed(3) + ' tratte ' + u.tar.n + (KM ? ' TARIFFARIO' : '') + ' err ' + Math.round(u.tar.errTipico * 100) + '%/' + Math.round(u.tar.err90 * 100) + '%',
        'import ' + u.nImp + ' export ' + u.nExp + ' insieme ' + u.tot + ' esclusi ' + JSON.stringify(u.sc), ''];
    visibili().concat(visibili(u.wk)).forEach(function (g) {
        r.push(g.n + ') ' + luoghi(g.I) + (g.I.tutti.length > 1 ? ' x' + g.I.tutti.length : '') + ' | ' + gma(g.I.q.giorno) + ' ' + orario(g.I.q) + ' | ' + g.I.o.carrier + ' ' + g.I.o.cont + ' | ' + porto(g.I.o.port));
        g.prop.forEach(function (p) { r.push('   ' + p.sigla + (p.scelti ? '*' : ' ') + ' ' + luoghi(p.E) + ' | ' + gma(p.E.q.giorno) + ' ' + orario(p.E.q) + ' | ' + p.E.o.cont + ' | ' + porto(p.E.o.port) + ' | ' + (p.reale ? '' : '~') + p.km + ' km' + (p.wk ? ' via Arezzo (' + p.wk.a.km + '+' + p.wk.b.km + ')' : '') + (p.risp === null ? '' : ' | risp ' + p.risp + ' km ' + p.perc + '%' + (p.vero ? '' : ' stim')) + (p.basso ? ' | basso' : '') + (p.lento ? ' | lento' : '') + (p.stretta ? ' | stretta' : '')); });
    });
    if (u.ignote.length) { r.push('', 'NON RICONOSCIUTE'); u.ignote.forEach(function (o) { r.push('   ' + o.address); }); }
    return r.join('\n');
}
function copia(b) {
    var ta = document.createElement('textarea'); ta.value = testo(); ta.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove();
    b.textContent = ok ? 'Copiato' : 'Copia non riuscita'; setTimeout(function () { b.textContent = 'Copia risultato'; }, 2000);
}
// Ricalcolo arrivato da solo (km o regole nuove): non cancella quello che si sta scrivendo nel modulo
function rifai() {
    if (!pronto) return;
    ['ditta:sug-rd', 'loc:sug-rl', 'azione:sug-ra', 'ore:sug-rh'].forEach(function (x) { var p = x.split(':'), e = document.getElementById(p[1]); if (e) bozza[p[0]] = e.value; });
    var ec = document.getElementById('sug-cerca'); if (ec) filtro.cerca = ec.value;
    var att = document.activeElement && document.activeElement.id, cur = att === 'sug-cerca' ? document.activeElement.selectionStart : 0, sel = document.querySelector('#t-suggeriti'), y = sel ? sel.scrollTop : 0;
    try { ultimo = calcola(); scelte = {}; disegna(); } catch (e) { console.error('[Suggeriti]', e); return; }
    if (sel) sel.scrollTop = y; if (att && /^sug-(r|cerca)/.test(att) && document.getElementById(att)) { var en = document.getElementById(att); en.focus(); if (att === 'sug-cerca') en.setSelectionRange(cur, cur); }
}
function aggiorna() {
    if (!pronto) return;   // parte da solo appena arrivano i dati
    try { scelte = {}; daChiedere = {}; ultimo = calcola(); disegna(); chiediKm(); }
    catch (e) { console.error('[Suggeriti]', e); var c = document.getElementById('suggeriti-content'); if (c) c.textContent = 'Errore nel calcolo dei suggerimenti: ' + e.message; }
}
var box = document.getElementById('suggeriti-content');
if (box) {
    box.addEventListener('click', function (e) { var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (a === 'ric') { aggiorna(); condividiRegole(); }
        if (a === 'azz') { filtro = { carrier: '', sbarco: [], imbarco: [], dal: '', al: '', conProposte: true, nuove: false, cerca: '' }; aggiorna(); }
        var campo = e.target.getAttribute && e.target.getAttribute('data-p');
        if (campo) {
            var val = e.target.getAttribute('data-v'), l = filtro[campo], ix = l.indexOf(val);
            if (ix >= 0) l.splice(ix, 1); else l.push(val);
            // L'imbarco cambia la scelta delle proposte, quindi va ricalcolato; lo sbarco filtra soltanto
            if (campo === 'imbarco') aggiorna(); else disegna();
        } if (a === 'copia') copia(e.target); if (a === 'addr') aggiungiRegola();
        var attr = function (n) { return e.target.getAttribute ? e.target.getAttribute(n) : null; };
        if (attr('data-vai')) vai(attr('data-vai'));
        if (attr('data-del')) { salvaRegole(regole().filter(function (x) { return x.id !== attr('data-del'); }), rimosse().filter(function (x) { return x.id !== attr('data-del'); }).concat({ id: attr('data-del'), rimossa: true, at: new Date().toISOString() })); if (inModifica === attr('data-del')) { inModifica = null; bozza = Object.assign({}, VUOTA); } regoleAperte = true; aggiorna(); stato('Regola rimossa'); condividiRegole(); }
        if (attr('data-mod')) { var rm = regole().find(function (x) { return x.id === attr('data-mod'); }); if (rm) apriForm(rm, rm.id); }
        if (attr('data-ign')) ignora(attr('data-ign'));
        if (attr('data-rip')) { salvaIgnorate(ignorate().filter(function (x) { return x.k !== attr('data-rip'); })); rifai(); stato('Proposta ripristinata'); }
        if (a === 'ript') { salvaIgnorate([]); rifai(); stato('Proposte ripristinate'); }
        if (a === 'annr') { inModifica = null; bozza = Object.assign({}, VUOTA); disegna(); }
        var da = function (x, azione) { var d = String(x.o.place || '').replace(/\s+/g, ' ').trim(), l = x.pos[azione === 'maiE' ? 0 : x.pos.length - 1]; apriForm({ ditta: d.replace(/,/g, ' '), loc: l.vera || l.orig || l.nome, azione: azione }); };
        if (attr('data-reg')) da(ultimo.tutti.find(function (x) { return x.n === attr('data-reg'); }).I, 'preferisci');
        if (attr('data-rege')) ultimo.tutti.forEach(function (x) { x.prop.forEach(function (p) { if (p.sigla === attr('data-rege')) da(p.E, 'maiE'); }); });
    });
    var attesa = null;
    box.addEventListener('input', function (e) {
        if (e.target.id !== 'sug-cerca') return; clearTimeout(attesa);
        attesa = setTimeout(function () { daChiedere = {}; rifai(); chiediKm(); }, 350);
    });
    box.addEventListener('toggle', function (e) { var d = e.target.getAttribute('data-d'); if (d === 'regole') regoleAperte = e.target.open; if (d === 'ignorate') ignorateAperte = e.target.open; if (d === 'weekend') weekendAperto = e.target.open; }, true);
    box.addEventListener('change', function (e) {
        if (e.target.id === 'sug-ra') { document.getElementById('sug-ro').style.display = e.target.value === 'ore' ? '' : 'none'; return; }
        if (e.target.getAttribute('data-s')) { scelte[e.target.getAttribute('data-s')] = e.target.value; return; }
        var f = e.target.getAttribute('data-f'), r = e.target.getAttribute('data-r');
        if (f) { filtro[f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; if (filtro.dal && filtro.al && filtro.al < filtro.dal) filtro[f === 'dal' ? 'al' : 'dal'] = filtro[f]; disegna(); }
        if (r) { var v = parseFloat(e.target.value); if (v >= 0 && !(r === 'velocita' && v < 10)) R[r] = v; aggiorna(); }
    });
}
var box2 = document.getElementById('migliora-content');
if (box2) box2.addEventListener('click', function (e) {
    var at = function (n) { return e.target.getAttribute ? e.target.getAttribute(n) : null; };
    if (at('data-a') === 'ric') aggiorna(); if (at('data-ign')) ignora(at('data-ign')); if (at('data-cambia')) cambiaRiutilizzo(at('data-cambia'));
});
caricaDati();
// A mezzogiorno (e a mezzanotte) cambia il primo giorno programmabile
setInterval(function () { if (ultimo && primoGiorno().getTime() !== ultimo.primo.getTime()) rifai(); }, 30000);
try { indexedDB.deleteDatabase('tcp_src'); } catch (e) {}   // archivio usato solo dalla versione precedente
window.tcpSuggeriti = { aggiorna: aggiorna, _calcola: calcola, _trova: trova, _tappe: tappe, _ar: andataRitorno, _primo: primoGiorno };
})();
