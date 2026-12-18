'use client';

import {useEffect, useState} from 'react';

export default function Visor() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // MapLibre and the receiver use browser APIs and the hydrated DOM.
    import('../frontend/main').catch(error => {
      console.error(error);
      setFailed(true);
    });
  }, []);
  return failed ? <div role="alert" id="visor-error">No se pudo iniciar el mapa. <button onClick={()=>location.reload()}>Volver a cargar</button></div> : null;
}
