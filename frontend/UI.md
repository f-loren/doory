# UI — Doory (FrameClub)

- **Profilo:** App (strumento grafico web con shell a pannelli e area di lavoro `100dvh`)
- **Token:** `src/styles/tokens.css` (due strati semantici allineati a FrameClub «Tela»)
- **Tema:** chiaro (alto contrasto via `[data-contrast='more']`)

## Direzione
- **Tono e pubblico:** strumento editoriale neutro ed elegante per i soci FrameClub (nessuna decorazione posticcia sul tema fotografia).
- **Gerarchia visiva:** sfondo tela `#f7f5f0`, superfici `#ffffff`, workspace `#efede7` con griglia di puntini `#ddd9ce`, inchiostro `#1c1b19` e **un solo pulsante primario giallo (`--color-cta`: `#ffd60a`) per vista**.
- **Densità:** compatta su griglia `4px` (`4, 8, 12, 16, 24px`), tipografia unica `Jost` (`tabular-nums` su misure e percentuali).

## Pattern dei componenti
- **Accesso e navigazione:** pulsante SSO «Entra con FrameClub» in primo piano quando OIDC è attivo; pillola fissa `‹ FrameClub` in alto a sinistra per tornare al gestionale.
- **Barra strumenti e pannelli:** tutti gli strumenti Canvas restano disponibili con priorità editoriale in cima (`Immagini`, `Testo`, `Livelli`, `Marchio`, …); il pannello Immagini resta aperto su desktop durante il montaggio multi-slide.
- **Livelli e blocchi editoriali:** badge `Citazione` / `Crediti` e ciclo rapido a 1 clic in `LayersPanel`, collegati agli interruttori in *Scarica* e alla vista doppia pagina (Spread A5).
- **Controlli / Touch:** target minimi `32×32px` su desktop e `44×44px` su schermi touch (`@media (pointer: coarse)`), `:focus-visible` sempre leggibile.

## Divieti del progetto
- Nessun colore letterale (`#hex`, `rgb()`, `hsl()`) nei fogli dei componenti: usare solo token semantici.
- Nessuna animazione su proprietà di layout: solo `transform` e `opacity` con `@media (prefers-reduced-motion: reduce)`.
- Mantenere sempre visibile il credito `AuthorCredit` («Doory by Siam, creator and maintainer of Doory»).
