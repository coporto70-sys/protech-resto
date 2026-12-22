/* Protech Resto · activa el diseño navideño del 1 de diciembre al 6 de enero; después vuelve solo el diseño de lujo.
   Apagar en este equipo: localStorage 'pr-navidad' = '0'. */
(function () {
  var c = '#1c120d';
  try {
    var f = new Date(), m = f.getMonth(), d = f.getDate();
    if (localStorage.getItem('pr-navidad') !== '0' && (m === 11 || (m === 0 && d <= 6))) { document.documentElement.classList.add('nv'); c = '#10291f'; }
  } catch (e) {}
  var t = document.querySelector('meta[name="theme-color"]'); if (t) t.content = c;
})();
