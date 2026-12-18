// =============================================================================
//  S.R.C - Km ResData per i riutilizzi (tasto 📏 nella scheda Riutilizzi)
//  Caricato dalla finestra monitor. Costruisce il giro completo del riutilizzo
//  (porto import > scarichi > tappa > carichi > porto export), chiede i km a
//  ResData tramite Cloudflare (funzione resdata-km) e mostra i punti trovati.
//  Salva i km solo quando si clicca "Usa questi km", come il tasto 🚚.
// =============================================================================
(function () {
'use strict';

// Codici ResData verificati il 18/12/2026
var PORTI = { LIV: { code: 7303, nome: 'LIVORNO PORTO' }, SPZ: { code: 6869, nome: 'LA SPEZIA PORTO' }, GOA: { code: 6153, nome: 'GENOVA PORTO' } };
// Localita' che valgono sempre come porto (anche come tappa o come scarico/carico)
var CITTA_PORTO = { 'LIVORNO': 'LIV', 'LA SPEZIA': 'SPZ', 'SPEZIA': 'SPZ', 'GENOVA': 'GOA' };
var TAPPE = { 'AREZZO': { code: 550, nome: 'AREZZO' }, 'TORTONA': { code: 15581, nome: 'TORTONA' }, 'BUTI': { code: 2032, nome: 'BUTI' },
              'PONTE A EGOLA': { code: 10962, nome: 'PONTE A EGOLA' }, 'PONSACCO': { code: 10948, nome: 'PONSACCO' } };

function norm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim(); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function leggi(k) { try { return JSON.parse(localStorage.getItem(k) || '[]') || []; } catch (e) { return []; } }
function chiavePair(p) { return (p.imp.contNr || p.imp.id) + '|' + (p.exp.contNr || p.exp.id); }

function codicePorto(t) { if (/spezia/i.test(t)) return 'SPZ'; if (/livorno/i.test(t)) return 'LIV'; if (/genova|genoa/i.test(t)) return 'GOA'; return ''; }

// Stesse regole della scheda Suggeriti per dividere le localita' di un indirizzo
function tappe(addr) {
    return String(addr || '')
        .replace(/(\([A-Z]{2}\s+\d{5}\)|\d{5}\s*\([A-Z]{2}\)|\([A-Z]{2}\)\s*\d{5})\s+(?=[^\s+])/g, '$1 + ')
        .split(/\s+\+\s+/).map(function (x) { return x.trim(); }).filter(Boolean);
}
function daLocalita(t) {
    var cap = (t.match(/(?:^|\D)(\d{5})(?!\d)/) || [])[1] || '';
    var pv = (t.match(/\(\s*([A-Z]{2})\b[^)]*\)/) || [])[1] || '';
    var pezzi = t.replace(/\([^)]*\)?/g, ',').replace(/\d{5}/g, ',').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var nome = pezzi.length ? pezzi[pezzi.length - 1] : t;
    var pc = CITTA_PORTO[norm(nome)];
    return pc ? { code: PORTI[pc].code, nome: PORTI[pc].nome, fisso: true, orig: t } : { nome: nome, pv: pv, cap: cap, orig: t };
}
function daPorto(t) { var c = codicePorto(t); return c ? { code: PORTI[c].code, nome: PORTI[c].nome, fisso: true, orig: 'porto ' + t } : { nome: String(t || '').trim(), pv: '', cap: '', orig: 'porto ' + t }; }
function daTappa(t) {
    var n = norm(t), pc = CITTA_PORTO[n];
    if (pc) return { code: PORTI[pc].code, nome: PORTI[pc].nome, fisso: true, orig: 'tappa ' + t };
    if (TAPPE[n]) return { code: TAPPE[n].code, nome: TAPPE[n].nome, fisso: true, orig: 'tappa ' + t };
    return { nome: String(t).trim(), pv: '', cap: '', orig: 'tappa ' + t };
}
function giroDi(p) {
    var l = [daPorto(p.imp.port)].concat(tappe(p.imp.address).map(daLocalita));
    if (p.tappa) l.push(daTappa(p.tappa));
    return l.concat(tappe(p.exp.address).map(daLocalita), [daPorto(p.exp.port)]);
}

// ── Cloudflare (stesso indirizzo e stessa chiave della bacheca) ──
function nuvola(corpo) {
    var url = (localStorage.getItem('tcp_bacheca_url') || '').replace(/\/+$/, ''), key = localStorage.getItem('tcp_bacheca_key') || '';
    if (!url || !key) return Promise.reject(new Error('collegamento alla bacheca non configurato (Riutilizzi > Impostazioni)'));
    return fetch(url + '/api/resdata-km', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key }, body: JSON.stringify(corpo) })
        .then(function (r) { return r.json().catch(function () { throw new Error(r.status === 404 || r.status === 405 ? 'funzione resdata-km non ancora pubblicata' : 'errore ' + r.status); })
            .then(function (d) { if (!r.ok && !d.punti) throw new Error(d.error || 'errore ' + r.status); return d; }); },
              function () { throw new Error('Cloudflare non raggiungibile'); });
}

// ── Finestra ──
var S = null;   // stato della finestra aperta
var LIMITE_MESE = 50000;   // chiamate ResData al mese previste dal contratto
var CSS = '#tcp-rd{position:fixed;inset:0;background:rgba(0,20,50,.45);z-index:99999;display:flex;align-items:center;justify-content:center;font-family:Arial,sans-serif}'
    + '#tcp-rd .bx{background:white;border-radius:8px;width:min(640px,94vw);max-height:90vh;overflow:auto;padding:16px 18px;color:#002856;font-size:12px;box-shadow:0 8px 30px rgba(0,0,0,.3)}'
    + '#tcp-rd h3{margin:0 0 6px;font-size:15px}#tcp-rd .s{color:#556;font-size:11px}#tcp-rd .tot{font-size:22px;font-weight:bold;margin:8px 0 2px}'
    + '#tcp-rd ol{margin:8px 0;padding-left:22px}#tcp-rd li{padding:4px 0;border-bottom:1px solid #eef2f8;line-height:1.45}#tcp-rd .tr{font-weight:bold}#tcp-rd .dv{color:#b35c00}'
    + '#tcp-rd button{background:#002856;color:white;border:none;border-radius:4px;padding:6px 12px;cursor:pointer;font-size:12px;font-weight:bold}#tcp-rd button.ok{background:#27ae60}#tcp-rd button.gr{background:#aaa}'
    + '#tcp-rd .lk{background:none;color:#1a65b8;border:none;padding:0 0 0 6px;text-decoration:underline;font-weight:normal;font-size:11px}#tcp-rd .er{background:#fbdcd8;color:#8b1a1a;border-radius:4px;padding:6px 8px;margin:8px 0}'
    + '#tcp-rd .in{background:#eef4fc;color:#002856;border-radius:4px;padding:6px 8px;margin:8px 0}#tcp-rd .b.nt{background:#ffe9b8;color:#6b4a00}'
    + '#tcp-rd .av{background:#ffe9b8;color:#6b4a00;border-radius:4px;padding:6px 8px;margin:8px 0}#tcp-rd .b{display:inline-block;border-radius:3px;padding:0 5px;font-size:10px;font-weight:bold;background:#e4e9f2;color:#33475f;margin-left:4px}'
    + '#tcp-rd .cb{background:#f4f8fd;border:1px solid #c8d8f0;border-radius:5px;padding:8px;margin-top:6px}#tcp-rd input[type=text]{border:1px solid #aac4e0;border-radius:4px;padding:5px 7px;font-size:12px;width:200px}'
    + '#tcp-rd .rs button{background:white;color:#002856;border:1px solid #aac4e0;margin:3px 4px 0 0;font-weight:normal;font-size:11px;padding:3px 8px}#tcp-rd .az{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}';

function chiudi() { var o = document.getElementById('tcp-rd'); if (o) o.remove(); S = null; }
function luogo(p) { var x = p ? [p.province, p.postalCode].filter(Boolean).join(' ') : ''; return p ? esc(p.description) + (x ? ' <span class="s">(' + esc(x) + ')</span>' : '') : '?'; }
function inviato(p) { return esc(p.nome) + (p.pv || p.cap ? ' <span class="s">(' + esc([p.pv, p.cap].filter(Boolean).join(' ')) + ')</span>' : ''); }

function disegna() {
    var o = document.getElementById('tcp-rd'); if (!o || !S) return;
    var p = S.pair, r = S.ris, h = '<style>' + CSS + '</style><div class="bx" role="dialog" aria-label="Km ResData"><h3>&#128207; Km ResData del giro completo</h3>';
    h += '<div class="s">' + esc(p.imp.carrier || '') + ' ' + esc(p.imp.cont || '') + ' \u00b7 ' + esc(p.imp.contNr || p.imp.id) + ' \u2192 ' + esc(p.exp.reqBranch ? (/^LEF/i.test(p.exp.reqBranch) ? '' : 'LEF ') + p.exp.reqBranch : (p.exp.contNr || p.exp.id)) + '</div>';
    if (S.weekend && !p.tappa) h += '<div class="av">Riutilizzo del weekend senza tappa intermedia: se l\u2019autista si ferma (es. Arezzo) impostala prima col tasto \u2691.</div>';
    if (S.caricando) h += '<p>Calcolo in corso\u2026</p>';
    else if (S.errore && !r) h += '<div class="er">' + esc(S.errore) + '</div>';
    if (r) {
        if (r.ok) {
            h += '<div class="tot">' + r.km + ' km</div><div class="s">' + (r.memoria ? 'gi\u00e0 calcolato in precedenza, nessuna chiamata consumata' + (r.at ? ' (' + new Date(r.at).toLocaleDateString('it-IT') + ')' : '') + ' \u00b7 <button class="lk" data-a="nuovo">richiedi di nuovo a ResData</button>' : 'appena calcolato da ResData') + '</div>';
        } else h += '<div class="in">' + esc(r.error || 'Km non calcolati') + '</div>';
        if (r.chiamateMese !== undefined) S.mese = r.chiamateMese;
        h += '<div style="margin-top:10px"><b>Tappe considerate</b> <span class="s">(a sinistra come risulta nel riutilizzo, in grassetto come l\u2019ha trovata ResData)</span></div><ol>';
        (r.punti || []).forEach(function (x, i) {
            var t = r.ok && r.trovati ? r.trovati[i] : null, diversa = t && !x.sost && !x.scelto && norm(t.description).indexOf(norm(x.nome).split(' ')[0]) < 0;
            var g = srcGiro(x.src), puoTogliere = i > 0 && i < r.punti.length - 1 && g >= 0;
            h += '<li>' + inviato(x) + (r.nonTrovato === i ? '<span class="b nt">da scegliere</span>' : '') + (x.daCap ? '<span class="b nt" title="Nome non trovato: ResData ha un solo comune con questo CAP">scelto dal CAP: ' + esc(x.daCap) + '</span>' : '') + (x.scelto ? '<span class="b">scelto a mano</span>' : '') + (x.sost ? '<span class="b" title="Sostituzione condivisa">\u2192 ' + esc(x.sost) + '</span><button class="lk" data-togli="' + esc(x.chiave) + '">togli sostituzione</button>' : '')
                + (t ? '<br><span class="tr' + (diversa ? ' dv' : '') + '">' + luogo(t) + '</span>' : '')
                + (x.fisso ? '' : '<button class="lk" data-cambia="' + i + '">cambia</button>') + (puoTogliere ? '<button class="lk" data-togli-tappa="' + g + '" title="Toglie questa tappa solo da questo calcolo">\u2715 togli tappa</button>' : '');
            if (S.cambia === i) {
                h += '<div class="cb"><input type="text" id="rd-q" value="' + esc(S.q != null ? S.q : x.nome) + '" aria-label="Nome da cercare"> <button data-a="cerca">Cerca su ResData</button>'
                    + (x.chiave ? '<div style="margin-top:6px"><label><input type="checkbox" id="rd-ric"' + (S.ricorda ? ' checked' : '') + '> ricorda per tutte le volte che trovo <b>' + esc(x.nome) + (x.pv ? ' (' + esc(x.pv) + ')' : '') + '</b> (vale anche per il collega)</label></div>' : '')
                    + (S.trovati && !S.q && r.nonTrovato === i ? '<div class="s" style="margin-top:6px">Punti ResData della stessa provincia con lo stesso CAP o un nome simile:</div>' : '') + '<div class="rs">' + (S.cercando ? '<span class="s">Cerco\u2026</span>' : S.trovati ? (S.trovati.length ? S.trovati.map(function (y, j) { return '<button data-scegli="' + j + '">' + esc(y.description) + ' (' + esc([y.province, y.postalCode].filter(Boolean).join(' ')) + ')</button>'; }).join('') : '<span class="s">Nessun punto trovato con questo nome.</span>') : '') + '</div>'
                    + (S.errCerca ? '<div class="er">' + esc(S.errCerca) + '</div>' : '') + '<div class="s" style="margin-top:4px">Ogni ricerca consuma una chiamata.</div></div>';
            }
            h += '</li>';
        });
        h += '</ol>';
        var via = S.giro.filter(function (x, i) { return S.tolti[i]; });
        if (via.length) h += '<div class="s">Tappe tolte da questo calcolo: ' + S.giro.map(function (x, i) { return S.tolti[i] ? esc(x.orig || x.nome) + ' <button class="lk" data-rimetti="' + i + '">rimetti</button>' : ''; }).filter(Boolean).join(' \u00b7 ') + '</div>';
        var arch = archivio(p);
        h += '<div class="s">Km attuali del riutilizzo: <b>' + (p.km || '\u2014') + '</b>' + (arch ? ' \u00b7 in archivio Tratte: <b>' + arch + '</b>' : '') + '</div>';
    }
    if (S.mese !== undefined) { var pc = S.mese / LIMITE_MESE; h += '<div class="s" style="margin-top:8px' + (pc >= 0.8 ? ';color:#b35c00;font-weight:bold' : '') + '">Chiamate ResData questo mese: ' + S.mese.toLocaleString('it-IT') + ' su ' + LIMITE_MESE.toLocaleString('it-IT') + (pc >= 1 ? ' \u2014 limite raggiunto' : pc >= 0.8 ? ' \u2014 vicino al limite' : '') + '</div>'; }
    h += '<div class="az">' + (r && r.ok ? '<button class="ok" data-a="usa">Usa questi km (' + r.km + ')</button>' : '') + ((r && !r.ok) || (!r && S.errore && !S.caricando) ? '<button data-a="riprova">Riprova</button>' : '') + '<button class="gr" data-a="chiudi">Chiudi</button></div></div>';
    o.innerHTML = h;
}
function archivio(p) {
    var tid = norm([p.imp.port, p.imp.address, p.tappa || '', p.exp.address, p.exp.port].join('||')), t = leggi('tcp_tratte').find(function (x) { return norm(x.id) === tid; });
    return t && t.km ? t.km : 0;
}

function attivi() { return S.giro.filter(function (x, i) { return !S.tolti[i]; }); }
function punti() {
    return attivi().map(function (x) {
        var k = norm(x.nome) + '|' + (x.pv || ''), o = S.forzati[k];
        return o ? { code: o.code, nome: x.nome, pv: x.pv } : (x.code ? { code: x.code, nome: x.nome, fisso: true } : { nome: x.nome, pv: x.pv, cap: x.cap });
    });
}
// Indice in S.giro del punto mandato in posizione src (le tappe tolte non vengono mandate)
function srcGiro(src) { var n = -1; for (var i = 0; i < S.giro.length; i++) { if (S.tolti[i]) continue; if (++n === src) return i; } return -1; }
function calcola(nuovo) {
    S.caricando = true; S.cambia = null; S.trovati = null; disegna();
    var io = S;
    nuvola({ azione: 'giro', punti: punti(), nuovo: !!nuovo }).then(function (d) {
        if (io !== S) return; S.caricando = false; S.ris = d; S.errore = '';
        // Punto non riconosciuto: apro subito la scelta, con i punti proposti da ResData
        if (!d.ok && d.nonTrovato != null && d.punti && d.punti[d.nonTrovato]) { S.cambia = d.nonTrovato; S.q = null; S.ricorda = true; S.trovati = d.suggeriti && d.suggeriti.length ? d.suggeriti : null; }
        disegna();
    }).catch(function (e) { if (io !== S) return; S.caricando = false; S.ris = null; S.errore = e.message; disegna(); });
}
function cerca() {
    var q = (document.getElementById('rd-q') || {}).value || ''; S.q = q; var c = document.getElementById('rd-ric'); if (c) S.ricorda = c.checked;
    S.cercando = true; S.errCerca = ''; S.trovati = null; disegna();
    var io = S;
    nuvola({ azione: 'cerca', testo: q }).then(function (d) {
        if (io !== S) return; S.cercando = false; if (d.chiamateMese !== undefined) S.mese = d.chiamateMese; if (d.ok) S.trovati = d.punti || []; else S.errCerca = d.error || 'Errore'; disegna();
    }).catch(function (e) { if (io !== S) return; S.cercando = false; S.errCerca = e.message; disegna(); });
}
function scegli(j) {
    var x = S.ris.punti[S.cambia], y = S.trovati[j], c = document.getElementById('rd-ric'), ricorda = c ? c.checked : false;
    if (!x || !y) return;
    var k = norm(x.nome) + '|' + (x.pv || '');
    if (ricorda && x.chiave) {
        S.caricando = true; disegna();
        nuvola({ azione: 'alias', chiave: x.chiave, punto: y }).then(function () { delete S.forzati[k]; calcola(); })
            .catch(function (e) { S.caricando = false; S.errCerca = 'Sostituzione non salvata: ' + e.message; disegna(); });
    } else { S.forzati[k] = y; calcola(); }
}
function togli(chiave) {
    if (!confirm('Tolgo la sostituzione per tutti (anche per il collega)?')) return;
    S.caricando = true; disegna();
    nuvola({ azione: 'alias', chiave: chiave, punto: null }).then(function () { calcola(); }).catch(function (e) { S.caricando = false; S.errore = e.message; disegna(); });
}
function usa() {
    var km = S.ris.km, l = leggi('tcp_mon_pairs'), i = l.findIndex(function (x) { return x.imp && x.exp && chiavePair(x) === S.chiave; });
    if (i < 0) { alert('Il riutilizzo non \u00e8 pi\u00f9 in elenco: km non salvati.'); return; }
    var vecchi = l[i].km || 0;
    if (vecchi && vecchi !== km && !confirm('Il riutilizzo ha gi\u00e0 ' + vecchi + ' km. Li sostituisco con ' + km + ' km di ResData?')) return;
    var ki = document.getElementById('tcp-km-modal-km');
    if (ki && typeof window.tcpSaveKm === 'function') { ki.value = km; window.tcpSaveKm(i); }   // stessa strada del tasto 🚚: riutilizzo + archivio Tratte
    else { alert('Impossibile salvare: riapri il monitor e riprova.'); return; }
    chiudi();
}

function apri(i) {
    var p = leggi('tcp_mon_pairs')[i]; if (!p || !p.imp || !p.exp) return;
    chiudi();
    var o = document.createElement('div'); o.id = 'tcp-rd'; document.body.appendChild(o);
    o.addEventListener('click', function (e) {
        if (e.target === o) { chiudi(); return; }
        var a = function (n) { return e.target.getAttribute ? e.target.getAttribute(n) : null; };
        if (a('data-a') === 'chiudi') chiudi();
        if (a('data-a') === 'usa') usa();
        if (a('data-a') === 'riprova') calcola();
        if (a('data-a') === 'nuovo') calcola(true);
        if (a('data-a') === 'cerca') cerca();
        if (a('data-cambia') !== null) { var n = +a('data-cambia'); S.cambia = S.cambia === n ? null : n; S.q = null; S.trovati = null; S.errCerca = ''; S.ricorda = true; disegna(); var q = document.getElementById('rd-q'); if (q) { q.focus(); q.select(); } }
        if (a('data-scegli') !== null) scegli(+a('data-scegli'));
        if (a('data-togli')) togli(a('data-togli'));
        if (a('data-togli-tappa') !== null) { S.tolti[+a('data-togli-tappa')] = true; calcola(); }
        if (a('data-rimetti') !== null) { delete S.tolti[+a('data-rimetti')]; calcola(); }
    });
    o.addEventListener('keydown', function (e) { if (e.key === 'Escape') chiudi(); if (e.key === 'Enter' && e.target.id === 'rd-q') cerca(); });
    S = { pair: p, chiave: chiavePair(p), giro: giroDi(p), forzati: {}, tolti: {}, ris: null, weekend: typeof window.tcpIsWeekend === 'function' && window.tcpIsWeekend(p), ricorda: true };
    calcola();
}

window.tcpResdata = { apri: apri, _giro: giroDi };
})();
