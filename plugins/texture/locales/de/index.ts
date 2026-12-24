// SPDX-License-Identifier: AGPL-3.0-only
// Der Textur-Arbeitsbereich: Deutsch. Dieselben Schlüssel wie ../en.

export default {
  // ---- Die Schritte der Rückgängig-Liste --------------------------------------------
  'texture.step.label': 'Textur',
  'texture.step.addLayer': 'Textur: Ebene {name} hinzufügen',
  'texture.step.fill': 'Textur: {name} füllen',
  'texture.step.smart': 'Textur: {name} auf ein gefundenes Teilstück legen',
  'texture.step.removeLayer': 'eine Ebene entfernen',
  'texture.step.updateLayer': 'eine Ebene ändern',
  'texture.step.setMask': 'eine Ebene malen',
  'texture.step.moveLayer': 'die Reihenfolge der Ebenen ändern',
  'texture.step.keepClear': 'Teilstücke frei halten',
  'texture.step.base': 'die Grundfläche wählen',
  'texture.step.cell': 'das Raster ändern',
  'texture.step.lift': 'die Textur abheben',
  'texture.step.crop': 'den Ausschnitt ändern',
  'texture.step.period': 'die Wiederholung suchen',
  'texture.step.mode': 'die Kachelung ändern',
  'texture.step.cleanup': 'die Bereinigung ändern',
  'texture.step.tile': 'die Kachel erzeugen',
  'texture.step.name': 'die Textur benennen',

  // ---- Die Kopie eines groben Bauteils, auf die die Ebenen gemalt werden --------------
  'texture.part.title': 'Gemalt wird auf',
  'texture.part.info':
    'Ein Bauteil aus dem CAD hat Punkte nur an Ecken und Rändern, keine in seinen Flächen, und eine Ebene wird Punkt für Punkt gemalt. Ein solches Bauteil bekommt mit der ersten Ebene eine feinere Kopie zum Malen: dieselbe Oberfläche, die langen Kanten geteilt. Das Bauteil selbst wird nie geändert. Vorschau, Eimer und Export lesen die Kopie.',
  'texture.part.on.copy': 'Eine feinere Kopie des Bauteils: {triangles} Dreiecke, Punkte höchstens {edge} auseinander. Das Bauteil selbst ist unverändert.',
  'texture.part.on.scan': 'Das Bauteil, wie es ist, auf seinen eigenen Punkten.',
  'texture.part.edge': 'Punkte höchstens',
  'texture.part.edge.hint': 'Wie weit die Punkte der Kopie auseinander liegen dürfen. Schon Gemaltes wird auf die neue Kopie übernommen.',
  'texture.part.make': 'Feinere Kopie erzeugen',
  'texture.part.make.title': 'Die langen Kanten einer Kopie des Bauteils teilen, damit es überall Punkte zum Malen gibt',
  'texture.part.asIs': 'Bauteil nehmen, wie es ist',
  'texture.part.asIs.title': 'Die Ebenen zurück auf die eigenen Punkte des Bauteils legen; was dazwischen gemalt war, geht verloren',
  'texture.part.step.asIs': 'Textur: das Bauteil bemalen, wie es ist',
  'texture.part.step.finer': 'Textur: feinere Kopie des Bauteils erzeugen',
  'texture.part.progress': 'Erzeuge eine feinere Kopie des Bauteils zum Malen …',
  'texture.part.status.made': 'Die Ebenen liegen auf einer feineren Kopie des Bauteils, Punkte höchstens {edge} auseinander: {triangles} Dreiecke. Das Bauteil selbst ist unverändert.',
  'texture.part.status.held': 'Punkte höchstens {edge} auseinander: feiner lässt sich die Kopie hier nicht machen, {triangles} Dreiecke. Das Bauteil selbst ist unverändert.',
  'texture.part.status.fine': 'Die Punkte des Bauteils liegen schon dicht genug zum Malen: Es braucht keine Kopie.',
}
