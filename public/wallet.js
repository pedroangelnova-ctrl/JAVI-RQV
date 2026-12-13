
/* Pantalla de tarjeta virtual RQS. No mostramos PAN/CVV inventados como si fueran reales. */
let cardVisible=false;
function cardLastFour(){
  // Identificador de ejemplo visual, no número de pago.
  return me?.card?.last4 || '';
}
function walletMarkup(){
  return `<section class="wallet-modal" id="walletModal" role="dialog" aria-modal="true" aria-label="Tarjeta virtual" hidden>
    <div class="wallet-top"><button class="wallet-back" id="walletBack" aria-label="Volver">‹</button>
    <div class="wallet-top-right"><button class="wallet-help" id="walletHelp" aria-label="Ayuda">?</button><button class="wallet-add" disabled>＋ Añadir</button></div></div>
    <div class="wallet-card" id="walletCard">
      <strong class="wallet-title" id="walletName"></strong><span class="wallet-tag">Virtual</span>
      <span class="wallet-last">•• </span>
      <div class="wallet-details" id="walletDetails" hidden></div>
    </div>
    <div class="wallet-tools">
      <button class="wallet-tool" id="walletReveal"><span aria-hidden="true">◉</span><strong>Mostrar datos</strong></button>
      <button class="wallet-tool" id="walletFreeze"><span aria-hidden="true">❄</span><strong>Bloquear</strong></button>
      <button class="wallet-tool" id="walletMore"><span aria-hidden="true">•••</span><strong>Más</strong></button>
    </div>
    <div class="wallet-empty">Aún sin transacciones</div>
    <p class="wallet-note">Tarjeta visual de recompensas RQS. No es una tarjeta de pago emitida por un banco.</p>
    <p class="wallet-status" id="walletStatus" role="status"></p>
  </section>`;
}
document.body.insertAdjacentHTML('beforeend',walletMarkup());
function closeWallet(){cardVisible=false;$('#walletModal').hidden=true;$('#walletDetails').hidden=true;$('#walletDetails').textContent='';$('#walletCard').classList.remove('revealed');}
function openWallet(){
  cardVisible=false;$('#walletDetails').hidden=true;$('#walletCard').classList.remove('revealed');
  if(!me?.card)return;
  $('.wallet-last').textContent='•• '+cardLastFour();
  $('#walletReveal').hidden=!me.card.ready;
  $('#walletName').textContent=(me?.name||'Javier').split(' ')[0];
  $('#walletStatus').textContent='';
  $('#walletReveal strong').textContent='Mostrar datos';
  $('#walletModal').hidden=false;
}
$('#card').onclick=openWallet;
$('#walletBack').onclick=closeWallet;
$('#walletHelp').onclick=()=>{$('#walletStatus').textContent='Tarjeta Saldo. No habilitada para pagos.';};
$('#walletFreeze').onclick=()=>{$('#walletStatus').textContent='El bloqueo de tarjetas de pago no está disponible en RQS.';};
$('#walletMore').onclick=()=>{$('#walletStatus').textContent='No hay más opciones para esta tarjeta.';};
$('#walletReveal').onclick=async()=>{
 if(cardVisible){cardVisible=false;$('#walletDetails').hidden=true;$('#walletDetails').textContent='';$('#walletCard').classList.remove('revealed');$('#walletReveal strong').textContent='Mostrar datos';return;}
 $('#walletStatus').textContent='';
 const pin=prompt('Introduce tu PIN RQS de seis dígitos');
 if(!pin)return;
 try{
  const d=await api('/card/details',token,'POST',{pin});
  if($('#walletModal').hidden)return;
  $('#walletDetails').innerHTML='<small>Número de prueba</small><div class="wallet-number">'+esc(d.test_number.replace(/(.{4})/g,'$1 ').trim())+'</div><div class="wallet-details-grid"><div><small>Fecha de validez</small><strong>'+esc(d.expiry)+'</strong></div><div><small>CVV de prueba</small><strong>'+esc(d.test_cvv)+'</strong></div></div><button type="button" class="wallet-copy" id="walletCopy">Copiar número de prueba</button>';
  $('#walletCopy').onclick=async()=>{if(!cardVisible)return;try{await navigator.clipboard.writeText(d.test_number);$('#walletStatus').textContent='Número copiado';}catch{ $('#walletStatus').textContent='No se pudo copiar el número'; }};
  $('#walletDetails').hidden=false;$('#walletCard').classList.add('revealed');cardVisible=true;$('#walletReveal strong').textContent='Ocultar datos';
 }catch(e){$('#walletStatus').textContent=e.message;}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeWallet();});
