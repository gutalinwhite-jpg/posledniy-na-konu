(() => {
 const apply = p => { if(p && ['earth','water','air','fire'].includes(p.element)) document.body.dataset.theme=p.element; };
 if(typeof socket !== 'undefined') {socket.on('identity', d=>apply(d.profile)); socket.on('profileUpdated',apply);}
})();
