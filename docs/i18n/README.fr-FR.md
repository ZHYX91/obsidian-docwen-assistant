# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant relie Obsidian à une installation locale de [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.fr-FR.md). Il nécessite Windows ou Linux, Obsidian 1.12.7 ou ultérieur et une version stable de DocWen 0.23.0 (Windows) / 0.17.0 (Linux) ou ultérieure.

> **DocWen est requis.** Installez une version compatible depuis [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), ou extrayez entièrement le ZIP portable proposé dans [DocWen Releases](https://github.com/ZHYX91/docwen/releases).

## Configuration requise et compatibilité

Utilisez Obsidian Desktop 1.12.7 ou ultérieur sous Windows ou Linux. Sous Linux, tout export exige une machine x64 et un système de fichiers permettant de créer le résultat en toute sécurité, même pour un seul fichier Word ou Excel.

Sous Windows, l’installation du Store est détectée via l’alias `docwen.exe`. Pour une installation manuelle, sélectionnez le dossier extrait ou un exécutable (`DocWen.exe` / `DocWenCLI.exe` sous Windows, `DocWen` / `DocWenCLI` sous Linux). Si le contrôle de connexion demande une mise à jour, mettez DocWen à jour et réessayez. Vous pouvez ouvrir l’application DocWen séparément.

**L’exportation de Markdown vers Word nécessite Machine 2.1.** Même si le test de connexion réussit, une mise à jour peut être nécessaire. Si un message vous y invite, mettez DocWen à jour et réessayez.

## Installation

### Installer DocWen et le plugin

1. Sous Windows, installez une version compatible de DocWen 0.23.0 ou ultérieure depuis [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), ou extrayez le paquet Windows de [DocWen Releases](https://github.com/ZHYX91/docwen/releases). Sous Linux x64, extrayez entièrement le paquet Linux de la même page.
2. Dans les paramètres d’Obsidian, ouvrez **Modules complémentaires → Parcourir**, recherchez DocWen Assistant et choisissez **Installer**. Pour l’installation manuelle, téléchargez `docwen-assistant-x.y.z.zip` depuis les [versions du plugin](https://github.com/ZHYX91/obsidian-docwen-assistant/releases) et copiez `main.js`, `manifest.json` et `styles.css` dans `<Vault>/.obsidian/plugins/docwen-assistant/`.
3. Après une installation manuelle, redémarrez Obsidian. Activez DocWen Assistant dans **Modules complémentaires**.
4. La version Windows du Store peut être détectée automatiquement. Pour Windows portable ou Linux, ouvrez **Paramètres → DocWen Assistant → Général**, choisissez **Choisir l’installation manuellement**, puis le dossier extrait ou l’exécutable.

**Exporter une première note vers Word.** Ouvrez une note Markdown et le panneau latéral de l’assistant. Choisissez **Exporter vers Word**, sélectionnez un dossier et confirmez l’export. Ouvrez le DOCX dans ce dossier. La note d’origine est conservée.

### Conserver les réglages lors des mises à jour

Lors d’une mise à jour manuelle, remplacez seulement `main.js`, `manifest.json` et `styles.css`. Conservez `data.json` pour garder vos réglages ; supprimez-le uniquement pour les réinitialiser. Gardez le nom de dossier `docwen-assistant`.

Le démarrage ne modifie pas vos réglages. Avant le premier enregistrement des anciens réglages modifiés, Assistant vérifie une copie de secours pour ce coffre sur cet appareil. Si l’enregistrement est bloqué, conservez le fichier actuel et suivez les [étapes de restauration](../architecture.md#settings-upgrades-and-recovery).

## Fonctionnalités

Le plugin ouvre les fichiers dans DocWen, exporte vers Word/Excel/Markdown avec une destination explicite, gère la numérotation des titres Markdown, relit le Markdown et propose **Vérifier la connexion à DocWen**.

## Utilisation

**Les commandes proposées dépendent du fichier ouvert.** Une conversion nécessite une capacité compatible du DocWen connecté. L’export enregistre une sortie distincte, tandis que la relecture ne modifie pas la note. **L’ajout ou le retrait de numéros de titres modifie le Markdown.** Le texte de l’éditeur, même non enregistré, ou le fichier enregistré est vérifié avant l’écriture. Si plusieurs éditeurs du même fichier ne peuvent être distingués, l’opération s’arrête.

Cliquez sur l’icône ou lancez **Ouvrir le panneau latéral DocWen Assistant** pour ouvrir ou sélectionner le panneau. Il s’ouvre même sans fichier ouvert ou sans configuration de DocWen.

Le panneau affiche les actions au-dessus de la relecture sur une seule page :

- **Actions** propose les formats d’export pris en charge par le fichier et DocWen, ainsi que **Ouvrir DocWen** et **Ouvrir dans DocWen**. Les boutons occupent deux colonnes si la place le permet, une seule dans un panneau étroit. Sans fichier local, les actions sur le fichier sont désactivées ; DocWen peut toujours être ouvert.
- **Relecture** suit la note Markdown actuelle. Choisissez **Vérifier** ou **Vérifier à nouveau** pour lancer la vérification ; pendant son exécution, le même emplacement permet de l’annuler. Le tri se trouve à côté. Les autres types de fichiers ne peuvent pas être relus.

Changer de note actualise l’affichage sans lancer de nouvelle vérification. Un résultat précédent est réutilisé uniquement si le texte actuel, y compris les modifications non enregistrées, et les réglages de relecture connus correspondent encore. Sinon, le panneau indique que la note n’a pas été vérifiée ou doit l’être à nouveau. Un résultat tardif d’une autre note ne remplace pas l’affichage actuel.

Les résultats récents restent dans un cache mémoire limité pour ce coffre. Fermer puis rouvrir le panneau permet de les retrouver ; recharger le plugin ou redémarrer Obsidian les efface. Ils ne sont enregistrés ni dans les notes ni dans `data.json`. Fermer le panneau annule sa vérification en cours. Si vous modifiez les dictionnaires ou la configuration de DocWen en dehors d’Assistant, choisissez **Vérifier à nouveau** ; ces changements ne sont pas toujours détectables automatiquement.

Faites un clic droit sur un fichier, puis ouvrez **DocWen** pour voir les actions disponibles : export, relecture et numérotation des titres. Dans la palette de commandes, choisissez **Vérifier la connexion à DocWen**. Vous pouvez aussi y lancer DocWen sans ouvrir de fichier.

Choisissez un modèle ou un préréglage de conversion si proposé, puis un dossier de sortie. Vérifiez la source, le format, la destination et les options, puis cliquez sur **Exporter**. La fenêtre reprend les réglages capturés pour cette tâche ; l’annulation ne lance aucune conversion. Un DOCX ou XLSX unique est enregistré directement dans le dossier choisi lorsque DocWen renvoie un seul fichier. Markdown et les sorties groupées conservent leur propre dossier avec les images et pièces jointes. Après l’export, cliquez sur **Ouvrir le dossier du résultat** dans la notification. Cette action ouvre le dossier contenant la sortie. Les fichiers et dossiers existants ne sont pas remplacés.

Dans l’explorateur de fichiers, sélectionnez plusieurs notes Markdown, faites un clic droit et choisissez **Regrouper les notes sélectionnées dans un document Word**. Choisissez un modèle et un dossier de destination. Pour une ou plusieurs notes, DocWen repère d’abord les images et les liens nécessaires au modèle. Assistant vérifie ces références. Vérifiez l’ordre des notes, le nombre d’images externes et les avertissements. Après confirmation, DocWen crée un seul fichier DOCX.

Obsidian détermine l’ordre. Pour le modifier, annulez et sélectionnez à nouveau les notes. Seule la première note renseigne les champs du modèle. Exportez les notes séparément pour conserver les champs de chacune.

## Captures d’écran

Exemples de l’interface sur ordinateur. L’exemple de relecture utilise une note fictive.

### Barre latérale de relecture

Examinez les problèmes par ligne ou par règle et revenez à la plage source correspondante sans réécrire la note.

![Barre latérale de relecture DocWen](../assets/docwen-assistant-proofread-en.png)

### Paramètres de relecture

Choisissez les vérifications dans l’onglet **Relecture** illustré ici. Le choix de l’installation de DocWen et la vérification de la connexion se trouvent dans l’onglet distinct **Général**.

![Paramètres de relecture](../assets/docwen-assistant-settings-en.png)

### Exporter des fichiers

Choisissez le format de sortie, vérifiez les options et indiquez où enregistrer le résultat.

![Export DocWen Assistant selon les capacités](../assets/docwen-assistant-export-en.png)

## Paramètres

Avant l’export Word, activez les **extensions d’entrée** nécessaires dans **DocWen → Paramètres → Analyser Markdown**. Elles sont désactivées à l’installation ; le préréglage d’entrée Obsidian active le groupe correspondant.

| Contenu ou tâche | Réglage dans DocWen |
| --- | --- |
| Cellules fusionnées de Structural Tables | Extension d’entrée Structural Tables |
| Légendes et renvois Number Suite | Extension d’entrée des légendes et renvois |
| Titres H7–H9 / notes de fin typées | Extensions d’entrée correspondantes |
| Word vers Markdown étendu | **Paramètres → Générer Markdown**: Extensions de sortie correspondantes |

L’export Word lit la syntaxe Number Suite même si ce plugin n’est pas installé. Les numéros exportés suivent les options DocWen, pas les numéros affichés uniquement par Number Suite. Les commandes séparées d’ajout ou de retrait des numéros de titres modifient la note source ; l’export ne la modifie pas.

Les paramètres sont répartis entre quatre onglets : Général, Exporter en Markdown, Exporter vers Word et Relecture. Chaque onglet contient les explications utiles. La langue suit Obsidian par défaut et peut être choisie dans les paramètres généraux. Utilisez les flèches ou les touches Début/Fin pour changer d’onglet.

La langue de l’interface change uniquement les textes et la disposition d’Assistant. La langue de conversion, les modèles et l’OCR dépendent des options de la tâche et des réglages de DocWen.

Si un format manque après une mise à jour de DocWen, lancez **Vérifier la connexion à DocWen** depuis la palette de commandes. Dans la zone **Actions** du panneau latéral, choisissez **Actualiser les formats d’export disponibles** pour recharger les formats du fichier actif.

## Limitations

- Pour exporter du Markdown vers Word, utilisez des images PNG, JPEG, GIF, BMP ou WebP. Une image SVG ou ICO intégrée bloque l’export. La taille cumulée des images est limitée à 6 Mo (6 000 000 octets). Une image réutilisée ne compte qu’une fois.
- Si le fichier change pendant le traitement, vérifiez son contenu avant de recommencer. Si la notification indique que l’écriture n’a pas pu être confirmée, regardez dans le dossier de sortie choisi si le fichier a déjà été créé avant de réessayer.

Un aller-retour par Word ne remplace pas une sauvegarde du Markdown original. Le contenu visible pris en charge peut être reconverti, mais certaines syntaxes, les notes intégrées et des détails de mise en page peuvent être perdus. Conservez la note source et vérifiez le document reconverti.

## Confidentialité et sécurité

Vos documents restent sur votre ordinateur. Pour l’export, la relecture et la numérotation des titres, le plugin transmet au DocWen local une copie temporaire du fichier choisi. Si la note est ouverte dans un seul éditeur, la copie contient aussi les modifications non enregistrées. Le plugin inclut les images explicitement référencées, sans chercher de fichiers sans rapport dans le Vault ni envoyer vos documents en ligne.

Pour déterminer les formats d’export disponibles, le plugin examine une copie temporaire du fichier enregistré. Lorsque vous choisissez **Ouvrir dans DocWen**, il transmet le chemin local du fichier d’origine à l’application de bureau DocWen.

L’export écrit dans le dossier choisi. La relecture ne modifie pas la note. La numérotation n’est appliquée que si la note d’origine reste au même emplacement et son texte est inchangé. Si la note est renommée ou remplacée pendant le traitement, relancez l’action sur la note actuelle. Le chemin d’installation du Store n’est pas enregistré dans les réglages du plugin. Voir la [spécification d’intégration](../cli-integration.md) pour les détails techniques.

## Utiliser les autres extensions

<details>
<summary>Quelles actions de ces extensions modifient mes notes ?</summary>

| Projet et guide | Affichage, source et sortie |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.fr-FR.md) | Crée les fichiers convertis. Les extensions d’entrée interprètent la syntaxe source ; les réglages d’export déterminent la sortie et sa numérotation. |
| [DocWen Assistant](../product-requirements.md) | L’export enregistre une sortie distincte ; la relecture est en lecture seule. Les actions explicites de numérotation des titres modifient le Markdown source. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.fr-FR.md) | Les vues du calendrier et des tâches lisent l’index. Modifier l’état ou la date d’une tâche écrit dans son Markdown source ; les actions de création ajoutent des notes. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.fr-FR.md) | Les réglages de suggestions changent les menus. Réordonner ou déplacer des valeurs modifie les listes YAML concernées et peut convertir des valeurs non textuelles en chaînes. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.fr.md) | Les règles filtrent les résultats d’analyse ou déterminent les connexions du graphe prises en compte. Elles ne réécrivent pas les liens des notes. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.fr.md) | Les vues montrent la structure des nœuds. Créer, déplacer, renommer, fusionner et supprimer modifie les notes, les dossiers ou les propriétés structurelles. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.fr.md) | Les numéros virtuels changent l’affichage. Les réglages par note enregistrent des propriétés ; écrire, supprimer ou renuméroter les numéros modifie le texte des titres. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.fr.md) | La lecture des tableaux et l’exemple d’apparence ne modifient pas les notes. Éditer un tableau écrit du Markdown ; la conversion en Base crée des fichiers d’enregistrement. |

</details>

## Développement

Utilisez Node.js 24.19.0 et npm 11.17.0. Exécutez `npm ci`, `npm run check` et `npm run release`. Le code source se trouve sous `src/`, les tests sous `tests/` ; les fichiers générés dans `dist/` et `release/` ne sont pas du code source.

Documents stables : [Exigences produit](../product-requirements.md) · [Spécification UX](../ux-spec.md) · [Architecture](../architecture.md) · [Stratégie de test](../testing-strategy.md)

Gouvernance du dépôt : [Journal des modifications](../../CHANGELOG.md) · [Contribuer](../../CONTRIBUTING.md) · [Sécurité](../../SECURITY.md)

## Assistance

Dans Obsidian, ouvrez **Général → Aide**, puis **Guide d’utilisation** ou **Signaler un problème**.

- Utilisez [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) pour vos questions, signalements de bugs et suggestions.
- Pour la conversion, l'OCR, la relecture ou le comportement CLI hors d'Obsidian, utilisez les [issues DocWen Core](https://github.com/ZHYX91/docwen/issues).
- Signalez les vulnérabilités et les problèmes de sécurité sensibles uniquement via le [formulaire privé de GitHub](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new).
- Seuls le propriétaire du dépôt et les collaborateurs invités peuvent soumettre des pull requests.

Avant toute publication, retirez le contenu privé des documents, les chemins de fichiers et de Vault, les journaux CLI, les emplacements d'exécutables et les identifiants.

## Licence

MIT © ZhengYX
