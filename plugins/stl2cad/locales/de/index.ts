// SPDX-License-Identifier: AGPL-3.0-only
// STL to CAD: Deutsch. Dieselben Schlüssel wie ../en.

export default {
  'stl2cad.tab.label': 'STL to CAD',
  'stl2cad.tab.title': 'Die Flächen eines aus CAD exportierten STL finden – Ebenen, Zylinder, Kegel, Kugeln, Tori, Gewindeflanken – und zu einem Volumenkörper bauen, gespeichert als STEP',

  // ---- Was gerade läuft ------------------------------------------------------------
  'stl2cad.busy.find': 'Die Flächen werden gesucht…',
  'stl2cad.busy.build': 'Der Volumenkörper wird gebaut…',
  'stl2cad.busy.step': 'Die STEP-Datei wird geschrieben…',
  'stl2cad.busy.edit': 'Die Flächen werden geändert…',
  'stl2cad.progress.find': 'Die Flächen werden gesucht',
  'stl2cad.progress.kernel': 'Der CAD-Kern wird geladen',
  'stl2cad.progress.sew': { one: '{n} Fläche wird vernäht', other: '{n} Flächen werden vernäht' },
  'stl2cad.progress.cut': { one: 'Der Raum um das Teil wird mit {n} Fläche zerschnitten', other: 'Der Raum um das Teil wird mit {n} Flächen zerschnitten' },
  'stl2cad.progress.sort': { one: '{n} Stück wird nach innen und außen sortiert', other: '{n} Stücke werden nach innen und außen sortiert' },
  'stl2cad.progress.join': { one: '{n} Stück wird zum Volumenkörper', other: '{n} Stücke werden zum Volumenkörper verbunden' },
  'stl2cad.progress.step': 'Die STEP-Datei wird geschrieben',

  // ---- Die Startseite -----------------------------------------------------------------
  'stl2cad.start.title': 'Ein aus CAD exportiertes STL öffnen',
  'stl2cad.start.blurb': 'Seine Flächen werden gefunden – Ebenen, Zylinder, Kegel, Kugeln, Tori, Gewindeflanken – und zu einem Volumenkörper gebaut, jede Fläche genau auf ihrer Form, gespeichert als STEP.',

  // ---- Das Netz -------------------------------------------------------------------------
  'stl2cad.mesh.title': 'Netz',
  'stl2cad.mesh.info.title': 'Das umzuwandelnde Netz',
  'stl2cad.mesh.info':
    'Ein aus CAD exportiertes STL: Seine Punkte liegen auf den wahren Flächen des Teils, und daran werden die Flächen erkannt. Ein 3D-Scan ist das nicht – seine Oberfläche ist gemessen, mit Rauschen, und hat keine Flächen zu finden. Einen Scan bauen Sie im Reverse engineer nach.',
  'stl2cad.mesh.triangles': { one: '{n} Dreieck', other: '{n} Dreiecke' },
  'stl2cad.mesh.none': 'Kein Netz geladen',
  'stl2cad.mesh.scan': 'Dieses Netz sieht nach einem Scan aus, nicht nach einem CAD-Export: Kaum zwei benachbarte Dreiecke liegen in einer Ebene. Seine Flächen werden nicht genau gefunden.',

  // ---- Die Flächen -------------------------------------------------------------------------
  'stl2cad.faces.title': 'Flächen',
  'stl2cad.faces.info.title': 'Die Flächen finden',
  'stl2cad.faces.info.find':
    '<b>Flächen finden</b> teilt das Netz in die Flächen des CAD-Teils, aus dem es kam, und nennt die Form jeder einzelnen: Ebene, Zylinder, Kegel, Kugel, Torus oder Flanke eines Gewindes, oder Freiform, wo keine davon jeden Punkt trifft. Jede Art hat ihre Farbe, die Grenzen zwischen den Flächen sind schwarz. Ein Klick auf eine Fläche zeigt, worauf sie liegt.',
  'stl2cad.faces.info.settings':
    '<b>Glatt bis</b> ist die schärfste Kante, die noch als Übergang zwischen zwei Facetten einer Rundung gilt; eine gröber geschnittene Rundung ergibt ebene Flächen. <b>Toleranz</b> ist, wie weit ein Punkt neben der Form seiner Fläche liegen darf; 0 nimmt ein Fünfzigtausendstel der Größe des Teils.',
  'stl2cad.faces.smooth': 'Glatt bis',
  'stl2cad.faces.tolerance': 'Toleranz',
  'stl2cad.faces.find': 'Flächen finden',
  'stl2cad.faces.again': 'Flächen neu finden',
  'stl2cad.faces.found': '{faces} auf {triangles} · {seconds} s · innerhalb {tolerance}',
  'stl2cad.faces.count': { one: '{n} Fläche', other: '{n} Flächen' },
  'stl2cad.kind.plane': 'Ebenen',
  'stl2cad.kind.cylinder': 'Zylinder',
  'stl2cad.kind.cone': 'Kegel',
  'stl2cad.kind.sphere': 'Kugeln',
  'stl2cad.kind.torus': 'Tori',
  'stl2cad.kind.helix': 'Gewindeflanken',
  'stl2cad.kind.freeform': 'Freiform',
  'stl2cad.kind.loose': 'Auf keiner Fläche',

  // ---- Eine Fläche in Worten ------------------------------------------------------------------
  'stl2cad.surface.plane': 'eine Ebene',
  'stl2cad.surface.cylinder': 'ein Zylinder, Ø {d}',
  'stl2cad.surface.cone': 'ein Kegel, Kegelwinkel {angle}°',
  'stl2cad.surface.sphere': 'eine Kugel, Ø {d}',
  'stl2cad.surface.torus': 'ein Torus, R {R}, r {r}',
  'stl2cad.surface.helix.right': 'die Flanke eines Rechtsgewindes, Steigung je Umdrehung {lead}, {angle}° zur Ebene quer zur Achse, Ø {d0} bis {d1}',
  'stl2cad.surface.helix.left': 'die Flanke eines Linksgewindes, Steigung je Umdrehung {lead}, {angle}° zur Ebene quer zur Achse, Ø {d0} bis {d1}',
  'stl2cad.surface.freeform': 'Freiform',
  'stl2cad.picked.exact': 'Fläche {id}: {surface} · {triangles} · fernster Punkt {off} daneben',
  'stl2cad.picked.freeform': 'Fläche {id}: {surface} · {triangles}',

  // ---- Flächen von Hand bearbeiten ---------------------------------------------------------------
  'stl2cad.edit.title': 'Flächen bearbeiten',
  'stl2cad.edit.info.select':
    'Ein Klick in die Ansicht wählt aus: eine ganze <b>Fläche</b>, das <b>ebene Stück</b> unter dem Zeiger oder ein einzelnes <b>Dreieck</b>. Mit Strg kommt es zur Auswahl hinzu oder geht wieder heraus. <b>Erweitern</b> nimmt alles hinzu, was über Kanten bis „Glatt bis“ zu erreichen ist.',
  'stl2cad.edit.info.make':
    '<b>Fläche bilden</b> macht aus der Auswahl eine neue Fläche – zwei ausgewählte Flächen werden so verschmolzen. Als „Einfachste passende“ liegt sie auf der ersten Form, die ihre Punkte innerhalb der Toleranz trifft, sonst ist sie Freiform; eine gewählte Form gilt bei jedem Abstand, der dann genannt wird. <b>Zu einer Fläche</b> gibt die Auswahl der Fläche, die als Nächstes angeklickt wird. <b>Herausnehmen</b> lässt sie auf keiner Fläche, grau gezeichnet: Ein Volumenkörper wird erst gebaut, wenn kein Dreieck so übrig ist. <b>Den Nachbarn geben</b> legt alle solchen Dreiecke auf die Nachbarfläche, die sie am besten trifft.',
  'stl2cad.edit.pick': 'Klick wählt',
  'stl2cad.edit.pick.face': 'Fläche',
  'stl2cad.edit.pick.flat': 'Ebenes Stück',
  'stl2cad.edit.pick.triangle': 'Dreieck',
  'stl2cad.edit.none': 'Nichts ausgewählt.',
  'stl2cad.edit.selected': '{triangles} ausgewählt, {faces}',
  'stl2cad.edit.selected.loose': '{triangles} ausgewählt, auf keiner Fläche',
  'stl2cad.edit.of': { one: 'auf {n} Fläche', other: 'auf {n} Flächen' },
  'stl2cad.edit.grow': 'Erweitern',
  'stl2cad.edit.grow.title': 'Alles hinzunehmen, was über Kanten bis „Glatt bis“ zu erreichen ist',
  'stl2cad.edit.clear': 'Nichts auswählen',
  'stl2cad.edit.kind': 'Neue Fläche liegt auf',
  'stl2cad.edit.kind.auto': 'Einfachste passende',
  'stl2cad.edit.kind.plane': 'Ebene',
  'stl2cad.edit.kind.cylinder': 'Zylinder',
  'stl2cad.edit.kind.cone': 'Kegel',
  'stl2cad.edit.kind.sphere': 'Kugel',
  'stl2cad.edit.kind.torus': 'Torus',
  'stl2cad.edit.kind.helix': 'Gewindeflanke',
  'stl2cad.edit.kind.freeform': 'Freiform',
  'stl2cad.edit.make': 'Fläche bilden',
  'stl2cad.edit.make.title': 'Aus der Auswahl eine neue Fläche machen; ganze ausgewählte Flächen werden verschmolzen',
  'stl2cad.edit.merge': 'Flächen verschmelzen',
  'stl2cad.edit.add': 'Zu einer Fläche…',
  'stl2cad.edit.add.title': 'Die Auswahl der Fläche geben, die als Nächstes angeklickt wird',
  'stl2cad.edit.add.now': 'Klicken Sie die Fläche an, zu der die Auswahl soll. Esc oder derselbe Knopf bricht ab.',
  'stl2cad.edit.remove': 'Herausnehmen',
  'stl2cad.edit.remove.title': 'Die Auswahl aus ihren Flächen nehmen und auf keiner lassen',
  'stl2cad.edit.absorb': 'Den Nachbarn geben',
  'stl2cad.edit.absorb.title': 'Jedes Dreieck auf keiner Fläche der Nachbarfläche geben, die es am besten trifft',
  'stl2cad.edit.loose': { one: '{n} Dreieck liegt auf keiner Fläche. Bis dahin lässt sich kein Volumenkörper bauen.', other: '{n} Dreiecke liegen auf keiner Fläche. Bis dahin lässt sich kein Volumenkörper bauen.' },
  'stl2cad.edit.did.held': 'Die Fläche liegt auf: {surface}, ihr fernster Punkt {off} daneben.',
  'stl2cad.edit.did.off': 'Die Fläche liegt auf: {surface}, aber ihr fernster Punkt ist {off} daneben, mehr als die Toleranz von {tolerance}.',
  'stl2cad.edit.did.freeform': 'Die Fläche ist Freiform.',
  'stl2cad.edit.did.nearest': 'Keine Form trifft diese Dreiecke innerhalb {tolerance}: Die Fläche ist Freiform. Am nächsten kam {surface}, {off} daneben.',
  'stl2cad.edit.did.pieces': { one: 'Es ist {n} Fläche.', other: 'Ihre Teile berühren sich nicht: Es sind {n} Flächen.' },
  'stl2cad.edit.fault.nothing': 'In der Auswahl ist nichts, was das ändern würde.',
  'stl2cad.edit.fault.noFace': 'Diese Fläche gibt es nicht.',
  'stl2cad.edit.fault.noFit': 'Keine Form dieser Art geht durch die Auswahl: Sie ist dafür zu klein oder zu eben.',

  // ---- Die Schritte zum Rückgängigmachen ----------------------------------------------------------
  'stl2cad.step.area': 'STL to CAD',
  'stl2cad.step.find': 'Flächen finden',
  'stl2cad.step.make': 'Fläche bilden',
  'stl2cad.step.add': 'zu einer Fläche geben',
  'stl2cad.step.remove': 'Dreiecke aus ihrer Fläche nehmen',
  'stl2cad.step.absorb': 'lose Dreiecke den Nachbarflächen geben',

  // ---- Der Volumenkörper -----------------------------------------------------------------------------
  'stl2cad.solid.title': 'Volumenkörper',
  'stl2cad.solid.info.title': 'Den Volumenkörper bauen',
  'stl2cad.solid.info':
    '<b>Körper bauen</b> macht aus den Flächen einen geschlossenen Volumenkörper, jede Fläche genau auf ihrer Form. Jede wird auf ihre Form gelegt und dort an ihren Kanten beschnitten, die das Netz angibt – seine Punkte liegen auf den Kanten des CAD-Modells –, und die Flächen werden vernäht. Wo sie sich nicht schließen lassen, wird stattdessen der Raum um das Teil mit den Formen der Flächen zerschnitten, und die Stücke im Inneren des Netzes werden zusammengesetzt. Die Flanke eines Gewindes wird als Spline-Fläche geschrieben, auf wenige Millionstel ihrer Größe genau, wie es CAD-Programme mit ihren tun. Eine Freiformfläche lässt sich nicht genau bauen; ein Netz mit einer wird abgelehnt.',
  'stl2cad.solid.build': 'Körper bauen',
  'stl2cad.solid.again': 'Körper neu bauen',
  'stl2cad.solid.save': 'STEP speichern…',
  'stl2cad.solid.closed': 'geschlossen, gültig',
  'stl2cad.solid.invalid': 'nicht gültig',
  'stl2cad.solid.bodies': { one: '{n} Körper', other: '{n} Körper' },
  'stl2cad.solid.volume': 'Volumen',
  'stl2cad.solid.volume.beside': '{volume} (Netz {mesh}, {percent} %)',
  'stl2cad.solid.by': 'Gebaut durch',
  'stl2cad.solid.by.sewn': 'Vernähen der Flächen',
  'stl2cad.solid.by.cut': 'Zerschneiden des Raums darum – {inside} von {all} Stücken innen',
  'stl2cad.solid.time': 'Dauer',
  'stl2cad.solid.why.freeform': {
    one: '{n} Fläche ist Freiform: Ein Volumenkörper wird nur aus Flächen auf Ebenen, Zylindern, Kegeln, Kugeln, Tori und Gewindeflanken gebaut.',
    other: '{n} Flächen sind Freiform: Ein Volumenkörper wird nur aus Flächen auf Ebenen, Zylindern, Kegeln, Kugeln, Tori und Gewindeflanken gebaut.',
  },
  'stl2cad.solid.why.loose': { one: '{n} Dreieck liegt auf keiner Fläche: Legen Sie es zuerst auf eine.', other: '{n} Dreiecke liegen auf keiner Fläche: Legen Sie sie zuerst auf eine.' },
  'stl2cad.solid.why.none': 'Es wurden keine Flächen gefunden.',
  'stl2cad.solid.why.sew': 'Die Flächen ließen sich nicht zu einem geschlossenen Volumenkörper vernähen.',
  'stl2cad.solid.why.many': 'Die Formen zerschneiden den Raum um das Teil in {cells} Stücke, mehr als die erlaubten {most}.',
  'stl2cad.solid.why.outside': 'Kein Stück des zerschnittenen Raums liegt im Netz: Ist es geschlossen, mit den Außenseiten nach außen?',
  'stl2cad.solid.why.kernel': 'Der CAD-Kern konnte den Volumenkörper nicht bauen: {reason}',
  'stl2cad.saved': '{name} gespeichert.',

  // ---- Was gezeigt wird ---------------------------------------------------------------------------------
  'stl2cad.show.title': 'Zeigen',
  'stl2cad.show.faces': 'Gefundene Flächen',
  'stl2cad.show.mesh': 'Netz wie geladen',

  // ---- Was schiefging -------------------------------------------------------------------------------------
  'stl2cad.error.noMesh': 'Öffnen Sie zuerst ein STL.',
  'stl2cad.error.noFaces': 'Finden Sie zuerst die Flächen.',
  'stl2cad.error.noSolid': 'Bauen Sie zuerst den Volumenkörper.',
  'stl2cad.error.solidGone': 'Der Volumenkörper ist weg – bauen Sie ihn neu.',
} as const
