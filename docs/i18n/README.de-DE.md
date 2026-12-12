# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant verbindet Obsidian mit einer lokalen [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.de-DE.md)-Installation. Erforderlich sind Windows oder Linux, Obsidian 1.12.7 oder neuer und eine stabile DocWen-Version ab 0.23.0 (Windows) / 0.17.0 (Linux).

> **DocWen ist erforderlich.** Installieren Sie eine kompatible Version aus dem [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) oder entpacken Sie die portable ZIP-Datei aus [DocWen Releases](https://github.com/ZHYX91/docwen/releases) vollständig.

## Voraussetzungen und Kompatibilität

Verwenden Sie Obsidian Desktop ab 1.12.7 unter Windows oder Linux. Unter Linux erfordert jeder Export x64 und ein Dateisystem, auf dem das Ergebnis sicher angelegt werden kann. Das gilt auch für eine einzelne Word- oder Excel-Datei.

Unter Windows erkennt das Plugin die Store-Installation über den Alias `docwen.exe`. Bei manueller Auswahl wählen Sie den entpackten Ordner oder eine Programmdatei (`DocWen.exe` / `DocWenCLI.exe` unter Windows, `DocWen` / `DocWenCLI` unter Linux). Fordert die Verbindungsprüfung ein Update an, aktualisieren Sie DocWen und versuchen Sie es erneut. Die DocWen-Desktop-App lässt sich separat öffnen.

**Für den Export von Markdown nach Word ist Machine 2.1 erforderlich.** Auch bei erfolgreicher Verbindungsprüfung kann ein Update erforderlich sein. Aktualisieren Sie DocWen bei entsprechender Aufforderung und versuchen Sie es erneut.

## Installation

### DocWen und das Plugin installieren

1. Installieren Sie unter Windows eine kompatible DocWen-Version ab 0.23.0 aus dem [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) oder entpacken Sie das Windows-Paket aus [DocWen Releases](https://github.com/ZHYX91/docwen/releases). Unter Linux x64 entpacken Sie das Linux-Paket derselben Seite vollständig.
2. Öffnen Sie in den Obsidian-Einstellungen **Externe Erweiterungen → Durchsuchen**, suchen Sie nach DocWen Assistant und wählen Sie **Installieren**. Manuell laden Sie `docwen-assistant-x.y.z.zip` von den [Plugin-Releases](https://github.com/ZHYX91/obsidian-docwen-assistant/releases) und kopieren `main.js`, `manifest.json` und `styles.css` nach `<Vault>/.obsidian/plugins/docwen-assistant/`.
3. Starten Sie Obsidian nach einer manuellen Installation neu. Aktivieren Sie DocWen Assistant unter **Externe Erweiterungen**.
4. Die Windows-Store-Version kann automatisch erkannt werden. Für portable Windows-Versionen und Linux wählen Sie unter **Einstellungen → DocWen Assistant → Allgemein** **Installation manuell auswählen** und wählen Sie anschließend den entpackten Ordner oder die Programmdatei.

**Eine Notiz als Word-Datei exportieren.** Öffnen Sie eine Markdown-Notiz und die Assistant-Seitenleiste. Wählen Sie **Als Word exportieren**, einen Ausgabeordner und bestätigen Sie den Export. Öffnen Sie dort die DOCX-Datei. Die Notiz bleibt erhalten.

### Einstellungen beim Update behalten

Ersetzen Sie bei manuellen Updates nur `main.js`, `manifest.json` und `styles.css`. Behalten Sie `data.json`, damit Ihre Einstellungen erhalten bleiben; löschen Sie die Datei nur zum Zurücksetzen. Der Ordnername bleibt `docwen-assistant`.

Beim Start bleiben Ihre Einstellungen unverändert. Vor dem ersten Speichern geänderter älterer Einstellungen prüft Assistant eine lokale Sicherung für diesen Vault. Falls das Speichern blockiert ist, behalten Sie die vorhandene Datei und folgen Sie der [Anleitung zur Wiederherstellung](../architecture.md#settings-upgrades-and-recovery).

## Funktionen

Die Erweiterung öffnet Dateien in DocWen, exportiert Word/Excel/Markdown mit einem ausdrücklich gewählten Ziel, verwaltet Markdown-Überschriftennummern, prüft Markdown und bietet die Funktion **DocWen-Verbindung prüfen** an.

## Verwendung

**Welche Befehle verfügbar sind, hängt von der Datei ab.** Die Konvertierung erfordert eine passende Funktion der verbundenen DocWen-Installation. Der Export speichert separate Ergebnisse; Korrekturlesen verändert die Notiz nicht. **Das Hinzufügen und Entfernen von Überschriftennummern ändert dagegen den Markdown-Text.** Vor dem Speichern werden Editorinhalt oder gespeicherte Datei auf Änderungen geprüft. Bei mehreren nicht eindeutig zuordenbaren Editoren derselben Datei wird abgebrochen.

Klicken Sie auf das Symbol oder führen Sie **DocWen Assistant-Seitenleiste öffnen** aus, um die Seitenleiste zu öffnen oder zu fokussieren. Sie lässt sich auch ohne geöffnete Datei oder eingerichtetes DocWen öffnen.

Die Seitenleiste zeigt die Aktionen über dem Korrekturlesen auf einer Seite:

- **Aktionen** bietet die von Datei und DocWen unterstützten Exportformate sowie **DocWen öffnen** und **In DocWen öffnen**. Bei ausreichendem Platz stehen die Schaltflächen in zwei Spalten, in schmalen Seitenleisten in einer. Ohne lokale Datei sind Dateiaktionen deaktiviert; DocWen lässt sich weiterhin öffnen.
- **Korrekturlesen** folgt der aktuellen Markdown-Notiz. Wählen Sie **Prüfen** oder **Erneut prüfen**, um die Prüfung zu starten. Währenddessen lässt sie sich an derselben Stelle abbrechen. Daneben befindet sich die Sortierung. Andere Dateitypen können nicht geprüft werden.

Ein Notizwechsel aktualisiert die Anzeige, ohne eine neue Prüfung zu starten. Ein früheres Ergebnis wird nur wiederverwendet, wenn der aktuelle Text einschließlich ungespeicherter Änderungen und die bekannten Prüfeinstellungen noch übereinstimmen. Andernfalls zeigt die Seitenleiste an, dass die Notiz noch nicht oder erneut geprüft werden muss. Verspätete Ergebnisse einer anderen Notiz ersetzen nicht die aktuelle Anzeige.

Die letzten Ergebnisse liegen in einem begrenzten Arbeitsspeicher-Cache für diesen Vault. Nach dem Schließen und erneuten Öffnen der Seitenleiste können sie wiederhergestellt werden; beim Neuladen des Plugins oder Neustart von Obsidian werden sie gelöscht. Sie werden weder in Notizen noch in `data.json` gespeichert. Das Schließen der Seitenleiste bricht ihre laufende Prüfung ab. Wenn Sie DocWen-Wörterbücher oder -Einstellungen außerhalb von Assistant ändern, wählen Sie **Erneut prüfen**; solche Änderungen sind nicht immer automatisch erkennbar.

Klicken Sie mit der rechten Maustaste auf eine Datei. Im Untermenü **DocWen** finden Sie die verfügbaren Aktionen für Export, Korrekturlesen und Überschriftennummerierung. Wählen Sie in der Befehlspalette **DocWen-Verbindung prüfen**. Dort können Sie DocWen auch ohne Datei starten.

Wählen Sie eine Vorlage oder ein Konvertierungsprofil, falls angeboten, und danach den Ausgabeordner. Prüfen Sie Quelldatei, Format, Ziel und Optionen und klicken Sie auf **Exportieren**. Die Übersicht verwendet die für diesen Auftrag erfassten Einstellungen; beim Abbrechen startet keine Konvertierung. Ein einzelnes DOCX oder XLSX wird direkt im gewählten Ordner gespeichert, wenn DocWen eine Datei liefert. Markdown und gruppierte Ergebnisse behalten ihren eigenen Ordner mit Bildern und Anhängen. Klicken Sie nach Abschluss in der Meldung auf **Ergebnisordner öffnen**. Dies öffnet den Ordner mit der Ausgabe. Vorhandene Dateien und Ordner bleiben erhalten.

Markieren Sie im Datei-Explorer mehrere Markdown-Notizen und wählen Sie im Kontextmenü **Ausgewählte Notizen in einem Word-Dokument zusammenführen**. Wählen Sie eine Vorlage und einen Ausgabeordner. Bei einer oder mehreren Notizen ermittelt DocWen zunächst, welche Bilder und Links die Vorlage benötigt. Assistant prüft die Verweise. Prüfen Sie die Reihenfolge, die Anzahl externer Bilder und die Warnungen. Nach Ihrer Bestätigung erstellt DocWen eine DOCX-Datei.

Obsidian gibt die Reihenfolge vor. Um sie zu ändern, brechen Sie ab und wählen Sie die Notizen erneut aus. Nur die erste Notiz liefert die Vorlagenfelder. Exportieren Sie die Notizen einzeln, um die jeweiligen Felder zu behalten.

## Screenshots

Beispiele der Desktop-Oberfläche. Das Korrekturbeispiel verwendet eine Testnotiz.

### Korrekturlese-Seitenleiste

Prüfen Sie Probleme nach Zeile oder Regel und springen Sie zum passenden Quellbereich, ohne die Notiz umzuschreiben.

![DocWen-Korrekturlese-Seitenleiste](../assets/docwen-assistant-proofread-en.png)

### Einstellungen zum Korrekturlesen

Wählen Sie die Prüfungen auf der hier gezeigten Registerkarte **Korrekturlesen**. Die Auswahl der DocWen-Installation und die Verbindungsprüfung befinden sich auf der separaten Registerkarte **Allgemein**.

![Einstellungen zum Korrekturlesen](../assets/docwen-assistant-settings-en.png)

### Dateien exportieren

Wählen Sie das Ausgabeformat, prüfen Sie die Optionen und legen Sie den Speicherort fest.

![Funktionsabhängiger DocWen-Assistant-Export](../assets/docwen-assistant-export-en.png)

## Einstellungen

Aktivieren Sie vor dem Word-Export unter **DocWen → Einstellungen → Markdown einlesen** die benötigten **Eingabe-Erweiterungen**. Bei einer Neuinstallation sind sie ausgeschaltet; die Obsidian-Eingabevoreinstellung aktiviert die zugehörige Gruppe.

| Inhalt oder Aufgabe | DocWen-Einstellung |
| --- | --- |
| Verbundene Structural-Tables-Zellen | Structural-Tables-Eingabe-Erweiterung |
| Number-Suite-Beschriftungen und Querverweise | Eingabe-Erweiterung für Beschriftungen und Verweise |
| H7–H9-Überschriften / typisierte Endnoten | Entsprechende Überschriften- / Endnoten-Eingabe-Erweiterungen |
| Word zurück in erweitertes Markdown | **Einstellungen → Markdown erzeugen**: Entsprechende Ausgabe-Erweiterungen |

Word-Export liest die Number-Suite-Syntax auch ohne installiertes Number Suite. Die Nummern im Export folgen den DocWen-Optionen, nicht den reinen Anzeigenummern von Number Suite. Die separaten Befehle zum Hinzufügen oder Entfernen von Überschriftennummern ändern die Quellnotiz; der Export tut das nicht.

Die Einstellungen sind auf vier Registerkarten verteilt: Allgemein, In Markdown exportieren, In Word exportieren und Korrekturlesen. Hinweise stehen direkt bei den jeweiligen Optionen. Die Sprache folgt standardmäßig Obsidian und lässt sich in den allgemeinen Einstellungen ändern. Mit den Pfeiltasten sowie Pos1/Ende können Sie zwischen den Registerkarten wechseln.

Die Oberflächensprache ändert nur Texte und Layout von Assistant. Ausgabesprache, Vorlagen und OCR werden durch die Aufgabenoptionen und DocWen-Einstellungen gesteuert.

Fehlt nach einem DocWen-Update ein Format, führen Sie in der Befehlspalette **DocWen-Verbindung prüfen** aus. Wählen Sie im Bereich **Aktionen** der Seitenleiste **Verfügbare Exportformate aktualisieren**, um die Formate für die aktuelle Datei neu zu laden.

## Einschränkungen

- Beim Word-Export aus Markdown werden PNG, JPEG, GIF, BMP und WebP unterstützt. Eingebettete SVG- oder ICO-Dateien verhindern den Export. Alle Bilder zusammen dürfen bis zu 6 MB (6.000.000 Byte) groß sein. Mehrfach verwendete Bilder zählen nur einmal.
- Hat sich die Datei während der Verarbeitung geändert, prüfen Sie vor dem nächsten Versuch die aktuelle Datei. Lässt sich das Schreiben laut Meldung nicht bestätigen, sehen Sie zuerst im gewählten Ausgabeordner nach, ob die Datei bereits vorhanden ist.

Eine Konvertierung zu Word und zurück ersetzt keine Sicherung des ursprünglichen Markdown. Unterstützte sichtbare Inhalte lassen sich zurückwandeln; nicht unterstützte Syntax, eingebettete Notizen und manche Layoutdetails können verloren gehen. Bewahren Sie die Quellnotiz auf und prüfen Sie das zurückgewandelte Dokument.

## Datenschutz und Sicherheit

Ihre Dokumente bleiben auf Ihrem Computer. Beim Exportieren, Korrekturlesen und Nummerieren von Überschriften übergibt das Plugin dem lokalen DocWen eine temporäre Kopie der ausgewählten Datei. Ist genau ein Editor für die Notiz geöffnet, enthält die Kopie auch ungespeicherte Änderungen. Es nimmt nur ausdrücklich verknüpfte Bilder hinzu, durchsucht den Vault nicht nach fremden Dateien und lädt keine Dokumente hoch.

Um die verfügbaren Exportformate zu ermitteln, prüft das Plugin eine temporäre Kopie der gespeicherten Datei. Wenn Sie **In DocWen öffnen** wählen, übergibt das Plugin der DocWen-Desktop-App den lokalen Pfad der Originaldatei.

Exporte werden im gewählten Ordner gespeichert; Korrekturlesen verändert keine Notiz. Überschriftennummern werden nur geschrieben, solange die ursprüngliche Notiz am selben Pfad liegt und ihr Text unverändert ist. Nach Umbenennen oder Ersetzen während der Verarbeitung führen Sie den Befehl erneut für die aktuelle Notiz aus. Der Store-Installationspfad wird nicht in den Plugin-Einstellungen gespeichert. Technische Details stehen in der [Integrationsbeschreibung](../cli-integration.md).

## Zusammenspiel mit anderen Plugins

<details>
<summary>Welche Aktionen dieser Plugins ändern meine Notizen?</summary>

| Projekt und Anleitung | Anzeige, Quelldateien und Ausgabe |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.de-DE.md) | Erzeugt konvertierte Dateien. Eingabeerweiterungen interpretieren die Quellsyntax; Exporteinstellungen bestimmen die Ausgabe und ihre Nummerierung. |
| [DocWen Assistant](../product-requirements.md) | Der Export speichert separate Ergebnisse; Korrekturlesen greift nur lesend zu. Ausdrückliche Aktionen für Überschriftennummern ändern den Markdown-Quelltext. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.de-DE.md) | Kalender- und Aufgabenansichten lesen den Index. Änderungen an Erledigungsstatus oder Datum schreiben in die Markdown-Quelle; Erstellungsaktionen legen Notizen an. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.de-DE.md) | Vorschlagseinstellungen ändern Menüs. Neuordnen oder Verschieben von Werten bearbeitet die betroffenen YAML-Listen und kann Nichttextwerte in Zeichenketten umwandeln. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.de.md) | Regeln filtern Analyseergebnisse oder bestimmen, welche Graphverbindungen zählen. Links in Notizen werden nicht umgeschrieben. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.de.md) | Ansichten zeigen die Knotenstruktur. Erstellen, Verschieben, Umbenennen, Zusammenführen und Löschen ändern Notizen, Ordner oder Struktureigenschaften. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.de.md) | Virtuelle Nummern ändern die Anzeige. Notizbezogene Einstellungen speichern Eigenschaften; Schreiben, Entfernen und Neunummerieren ändern den Überschriftentext. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.de.md) | Die Tabellenansicht und das Darstellungsbeispiel bearbeiten keine Notizen. Tabellenbearbeitung schreibt Markdown; die Umwandlung in eine Base erstellt Datensatzdateien. |

</details>

## Entwicklung

Verwenden Sie Node.js 24.19.0 und npm 11.17.0. Führen Sie `npm ci`, `npm run check` und `npm run release` aus. Quellcode liegt unter `src/`, Tests unter `tests/`; erzeugte Dateien in `dist/` und `release/` sind kein Quellcode.

Stabile Dokumente: [Produktanforderungen](../product-requirements.md) · [UX-Spezifikation](../ux-spec.md) · [Architektur](../architecture.md) · [Teststrategie](../testing-strategy.md)

Repository-Governance: [Änderungsprotokoll](../../CHANGELOG.md) · [Mitwirken](../../CONTRIBUTING.md) · [Sicherheit](../../SECURITY.md)

## Support

In Obsidian finden Sie unter **Allgemein → Hilfe** das **Benutzerhandbuch** und die Option **Problem melden**.

- Nutzen Sie [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) für Fragen, Fehlermeldungen und Vorschläge.
- Konvertierung, OCR, Korrektur oder CLI-Verhalten außerhalb von Obsidian gehört zu den [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues).
- Melden Sie Schwachstellen und vertrauliche Sicherheitsprobleme ausschließlich über das [private Meldeformular von GitHub](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new).
- Nur der Inhaber des Repositorys und eingeladene Mitwirkende dürfen Pull Requests einreichen.

Entfernen Sie vor öffentlichen Beiträgen private Dokumentinhalte, Datei- und Vault-Pfade, CLI-Protokolle, Programmpfade und Zugangsdaten.

## Lizenz

MIT © ZhengYX
