(function () {
  'use strict';
  var C = window.VOO_CONFIG || {};
  var URL_API = (C.SCRIPT_URL || '').trim();
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var guardado = {
    get: function () { try { return JSON.parse(localStorage.getItem('voo-reserva') || 'null'); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem('voo-reserva', JSON.stringify(v)); } catch (e) {} },
    del: function () { try { localStorage.removeItem('voo-reserva'); } catch (e) {} }
  };
  var brl = function (v) { return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };

  function api(params) {
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    return fetch(URL_API + '?' + q).then(function (r) { return r.json(); });
  }
  function apiPost(dados) {
    return fetch(URL_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(dados) })
      .then(function (r) { return r.json(); });
  }

  /* ---------- PIX copia e cola (padrão BR Code do Banco Central) ---------- */
  function campo(id, valor) { valor = String(valor); return id + String(valor.length).padStart(2, '0') + valor; }
  function semAcento(s, max) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, max); }
  function crc16(s) {
    var crc = 0xFFFF;
    for (var i = 0; i < s.length; i++) {
      crc ^= s.charCodeAt(i) << 8;
      for (var j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }
  function pixCopiaECola(valor, txid) {
    var p = campo('00', '01') +
      campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', C.PIX_CHAVE) + campo('02', semAcento('Passagem ' + txid, 40))) +
      campo('52', '0000') + campo('53', '986') + campo('54', Number(valor).toFixed(2)) +
      campo('58', 'BR') + campo('59', semAcento(C.PIX_NOME || 'VOO GASTRONOMICO', 25)) +
      campo('60', semAcento(C.PIX_CIDADE || 'TERESINA', 15)) +
      campo('62', campo('05', semAcento(txid, 25).replace(/ /g, ''))) + '6304';
    return p + crc16(p);
  }
  function qrSvg(texto) {
    var q = qrcode(0, 'M'); q.addData(texto); q.make();
    return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }

  /* ---------- valor e vagas ---------- */
  var form = $('#form-reserva');
  var aviso = $('#aviso-form');
  // o valor vem da planilha (ajustes do check-in); o config.js só vale se o site ainda não estiver ligado ao script
  function mostraValor(v) { $('#preco').textContent = brl(v); $('#btn-valor').textContent = brl(v); }
  function fecharVendas(msg) {
    form.querySelectorAll('input,select,textarea,button').forEach(function (el) { el.disabled = true; });
    aviso.textContent = msg; aviso.hidden = false;
  }
  if (!URL_API) {
    if (C.VALOR) mostraValor(C.VALOR);
    fecharVendas('As vendas ainda não abriram. Volte em breve.');
  } else {
    api({ acao: 'config' }).then(function (c) {
      if (c.erro) { fecharVendas('As vendas ainda não abriram. Volte em breve.'); return; }
      if (c.valor) mostraValor(c.valor);
      if (c.abertas === false) { $('#restantes').textContent = ''; fecharVendas('As inscrições estão fechadas no momento.'); return; }
      $('#restantes').textContent = c.restantes === 1 ? '1 lugar disponível' : c.restantes + ' lugares disponíveis';
      if (c.restantes <= 0) fecharVendas('As vagas esgotaram. Obrigado pelo interesse!');
    }).catch(function () {
      $('#preco').textContent = '';
      aviso.textContent = 'Não foi possível consultar as vagas agora. Tente de novo em instantes.'; aviso.hidden = false;
    });
  }

  $('#whatsapp').addEventListener('input', function (e) {
    var d = e.target.value.replace(/\D/g, '').slice(0, 11);
    e.target.value = d.length > 6 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, d.length - 4) + '-' + d.slice(-4) : d.length > 2 ? '(' + d.slice(0, 2) + ') ' + d.slice(2) : d;
  });

  /* ---------- reserva ---------- */
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    aviso.hidden = true;
    var btn = $('#btn-comprar');
    var dados = {
      nome: form.nome.value, email: form.email.value, whatsapp: form.whatsapp.value,
      publico: form.publico.value, restricao: form.restricao.value, consentimento: form.consentimento.checked
    };
    btn.disabled = true; btn.dataset.txt = btn.dataset.txt || btn.innerHTML; btn.textContent = 'Gerando seu PIX...';
    apiPost(dados).then(function (r) {
      if (r.erro) throw new Error(r.erro);
      guardado.set({ codigo: r.codigo, email: r.email });
      abrirReserva(r.codigo, r.email);
    }).catch(function (err) {
      aviso.textContent = err.message || 'Não foi possível concluir. Tente novamente.'; aviso.hidden = false;
    }).then(function () { btn.disabled = false; btn.innerHTML = btn.dataset.txt; });
  });

  /* ---------- acompanhamento ---------- */
  var timer = null;
  function abrirReserva(codigo, email) {
    clearTimeout(timer);
    var area = $('#area-reserva');
    area.hidden = false;
    area.innerHTML = '<p class="carregando">Consultando sua reserva...</p>';
    area.scrollIntoView({ behavior: 'smooth', block: 'start' });
    (function consulta() {
      api({ acao: 'status', codigo: codigo, email: email }).then(function (r) {
        if (r.erro) throw new Error(r.erro);
        if (r.status === 'PAGO' && r.assento !== '' && r.assento != null) { mostraPassagem(r); return; }
        if (r.status === 'PAGO') { mostraPago(r); timer = setTimeout(consulta, 30000); return; }
        if (r.status === 'AGUARDANDO PIX') { mostraPix(r); timer = setTimeout(consulta, 20000); return; }
        area.innerHTML = '';
        var p = document.createElement('div'); p.className = 'cartao-msg';
        p.innerHTML = '<h3>Reserva ' + (r.status === 'EXPIRADO' ? 'expirada' : 'cancelada') + '</h3><p>Esta reserva não está mais ativa. Faça uma nova, se ainda houver vagas.</p>';
        area.appendChild(p);
        guardado.del();
      }).catch(function (err) {
        area.innerHTML = '';
        var p = document.createElement('p'); p.className = 'erro'; p.textContent = err.message || 'Erro ao consultar.';
        area.appendChild(p);
      });
    })();
  }

  function mostraPix(r) {
    var area = $('#area-reserva');
    if ($('#pix-box', area)) return; // já está na tela; só continua consultando
    var codigo = pixCopiaECola(r.valor, r.codigo);
    area.innerHTML =
      '<div id="pix-box" class="pix">' +
      '<p class="rotulo">Reserva <span data-c></span> • aguardando PIX</p>' +
      '<h3>Pague o PIX para garantir sua vaga</h3>' +
      '<p>Pague <b data-v></b> pelo QR Code ou pelo PIX copia e cola. O código da sua passagem já vai na mensagem do PIX. Enviamos tudo também para o seu e-mail.</p>' +
      '<p class="aviso48">Depois do pagamento, em até 48 horas você recebe a confirmação por e-mail.</p>' +
      '<div class="pix-grid"><div class="qr" data-q></div><div>' +
      '<label for="copia">PIX copia e cola</label><textarea id="copia" readonly data-p></textarea>' +
      '<button type="button" class="btn" data-copiar>Copiar código</button>' +
      '<p class="aguardando"><span class="pulso"></span> Aguardando a confirmação da equipe</p>' +
      '<p class="nota">Quando a equipe confirmar, você recebe um e-mail de pagamento confirmado. O cartão de embarque chega depois, quando seu assento for definido. Guarde o código <b data-c2></b>.</p>' +
      '</div></div>' +
      '<p class="aviso48">Depois do pagamento, em até 48 horas você recebe a confirmação por e-mail.</p>' +
      '</div>';
    $('[data-c]', area).textContent = r.codigo;
    $('[data-c2]', area).textContent = r.codigo;
    $('[data-v]', area).textContent = brl(r.valor);
    $('[data-q]', area).innerHTML = qrSvg(codigo);
    $('[data-p]', area).value = codigo;
    $('[data-copiar]', area).addEventListener('click', function (e) {
      var t = $('#copia'); t.select();
      var feito = function () { e.target.textContent = 'Copiado!'; setTimeout(function () { e.target.textContent = 'Copiar código'; }, 2000); };
      if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(feito, function () { document.execCommand('copy'); feito(); });
      else { document.execCommand('copy'); feito(); }
    });
  }

  function mostraPago(r) {
    var area = $('#area-reserva');
    area.innerHTML = '';
    var p = document.createElement('div'); p.className = 'cartao-msg';
    p.innerHTML = '<p class="rotulo">Reserva <span data-c></span> • pagamento confirmado</p>' +
      '<h3>Pagamento confirmado! Sua vaga está garantida.</h3>' +
      '<p class="aguardando"><span class="pulso"></span> Aguardando a definição do seu assento</p>' +
      '<p class="nota">Quando o assento for definido, o cartão de embarque com o QR Code do check-in aparece aqui e chega no seu e-mail.</p>';
    $('[data-c]', p).textContent = r.codigo;
    area.appendChild(p);
  }

  function mostraPassagem(r) {
    var area = $('#area-reserva');
    var tpl = $('#tpl-passagem').content.cloneNode(true);
    $('[data-nome]', tpl).textContent = r.nome;
    $('[data-codigo]', tpl).textContent = r.codigo;
    $('[data-codigo2]', tpl).textContent = r.codigo;
    $('[data-assento]', tpl).textContent = String(r.assento).padStart(2, '0');
    $('[data-barras]', tpl).innerHTML = qrSvg(r.codigo);
    area.innerHTML = '<h3 class="ok">Embarque confirmado! Boa viagem.</h3>';
    area.appendChild(tpl);
    $('[data-imprimir]', area).addEventListener('click', function () { window.print(); });
  }

  /* ---------- minha passagem ---------- */
  $('#form-voucher').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!URL_API) return;
    var c = this.codigo.value.trim().toUpperCase(), m = this.email.value.trim().toLowerCase();
    guardado.set({ codigo: c, email: m });
    abrirReserva(c, m);
  });
  var g = URL_API && guardado.get();
  if (g) { $('#lembrete').hidden = false; $('#lembrete button').addEventListener('click', function () { abrirReserva(g.codigo, g.email); }); }

})();
