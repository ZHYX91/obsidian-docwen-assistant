# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant は Obsidian とローカルの [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.ja-JP.md) を接続します。Windows または Linux、Obsidian 1.12.7 以降、安定版 DocWen 0.23.0 (Windows) / 0.17.0 (Linux) 以降 が必要です。

> **DocWen 本体が必要です。** [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) から互換バージョンをインストールするか、[DocWen Releases](https://github.com/ZHYX91/docwen/releases) のポータブル ZIP を完全に展開してください。

## 要件と互換性

Windows または Linux のデスクトップ版 Obsidian 1.12.7 以降が必要です。Linux でのエクスポートには、Word や Excel を1ファイルだけ保存する場合も、x64 環境と安全にファイルを作成できるファイルシステムが必要です。

Windows の Store 版は `docwen.exe` エイリアスを使って自動検出されます。手動では、展開したフォルダーか実行ファイル（Windows は `DocWen.exe` / `DocWenCLI.exe` のいずれか、Linux は `DocWen` / `DocWenCLI` のいずれか）を選びます。接続確認で更新を求められたら、DocWen を更新して再試行してください。DocWen のデスクトップアプリは単独でも開けます。

**Markdown から Word へのエクスポートには Machine 2.1 が必要です。** 接続テストが成功しても、更新が必要な場合があります。案内が表示されたら DocWen を更新して再試行してください。

## インストール

### DocWen とプラグインをインストール

1. Windows では [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) から互換性のある DocWen 0.23.0 以降をインストールするか、[DocWen Releases](https://github.com/ZHYX91/docwen/releases) の Windows パッケージを完全に展開します。Linux x64 では同じページの Linux パッケージを展開します。
2. Obsidian の設定で **コミュニティプラグイン → 閲覧**を開き、DocWen Assistant を検索して**インストール**を選びます。 手動の場合は[プラグインのリリース](https://github.com/ZHYX91/obsidian-docwen-assistant/releases)から `docwen-assistant-x.y.z.zip` を取得し、`main.js`、`manifest.json`、`styles.css` を `<Vault>/.obsidian/plugins/docwen-assistant/` にコピーします。
3. 手動インストール後は Obsidian を再起動します。**コミュニティプラグイン**で DocWen Assistant を有効にしてください。
4. Windows の Store 版は自動検出できます。Windows ポータブル版と Linux では **設定 → DocWen Assistant → 一般**で**インストール先を手動で選択**を選び、展開したフォルダーまたは実行ファイルを指定します。

**ノートを Word に書き出す** Markdown ノートとアシスタントのサイドバーを開きます。**Word にエクスポート** を選び、保存先フォルダーを指定して確定します。そのフォルダーで DOCX を開けます。元のノートはそのまま残ります。

### 更新時に設定を残す

手動更新では `main.js`、`manifest.json`、`styles.css` のみ置き換えます。設定を残すには `data.json` を保持し、リセットしたい場合だけ削除してください。フォルダー名は `docwen-assistant` のままにします。

起動時に設定は書き換わりません。旧版の設定への変更を初めて保存する前に、現在の保管庫の復元用コピーをこの端末に保存し、検証します。保存できない場合は元のファイルを残し、[復元手順](../architecture.md#settings-upgrades-and-recovery)を確認してください。

## 機能

DocWen でのファイル表示、出力先を明示した Word／Excel／Markdown 変換、Markdown 見出し番号の追加・削除、校正、**DocWen 接続を確認**コマンドを利用できます。

## 使用方法

**操作は現在のファイルに応じて表示されます。** 変換コマンドはファイルの内容と接続先 DocWen の対応機能によって利用可否が決まります。書き出しは選択したフォルダー内に別の出力を保存し、校正はノートを書き換えません。**見出し番号の追加・削除は Markdown 自体を変更します。** 実行前に編集中の内容や保存済みファイルを照合し、同じノートの編集元を一意に判定できなければ停止します。

リボンアイコンをクリックするか、**DocWen Assistant サイドバーを開く**を実行すると、サイドバーを開くかフォーカスを移します。ファイルを開いていない場合や DocWen が未設定の場合も開けます。

サイドバーは 1 ページで、上部に操作、下部に校正を表示します。

- **操作**：ファイルと DocWen が対応するエクスポート形式に加え、**DocWen を開く**と**DocWen で開く**を表示します。幅に余裕があればボタンは 2 列、狭いサイドバーでは 1 列になります。ローカルファイルがない場合はファイル操作が無効になりますが、DocWen は開けます。
- **校正**：現在の Markdown ノートに追従します。**校正する**または**再校正する**で実行し、実行中は同じ位置からキャンセルできます。並べ替えボタンは隣にあります。他のファイル形式は校正できません。

ノートの切り替えでは表示だけを更新し、新しい校正は始めません。未保存の編集を含む現在の本文と、既知の校正設定が一致する場合は前回の結果を再利用します。一致しない場合は未校正または再校正が必要と表示します。別のノートの結果が遅れて届いても、現在のノートの表示を置き換えません。

最近の結果は、この保管庫専用の容量制限付きメモリキャッシュに保持します。サイドバーを閉じて開き直すと復元できますが、プラグインの再読み込みや Obsidian の再起動で消えます。ノートや `data.json` には保存しません。サイドバーを閉じると、そのサイドバーで実行中の校正をキャンセルします。Assistant の外で DocWen の辞書や設定を変更した場合は、**再校正する**を選んでください。そのような変更は自動検出できない場合があります。

ファイルを右クリックし、**DocWen** を開くと、そのファイルで使えるエクスポート、校正、見出し番号の操作が表示されます。接続を確認するには、コマンドパレットで「**DocWen 接続を確認**」を選びます。ファイルを開かずに DocWen を起動することもできます。

テンプレートや変換プリセットが表示されたら選択し、出力先フォルダーを指定します。元ファイル、形式、保存先、今回の設定を確認して**エクスポート**を押します。確認画面はそのタスクで取得した設定を使い、キャンセルすると変換は始まりません。DocWen が単一の DOCX または XLSX を返す場合は、選択したフォルダーに直接保存します。Markdown と複数の出力は、画像や添付ファイルを含む独立した結果フォルダーに保存します。完了通知の**結果フォルダーを開く**から確認できます。出力先のフォルダーが開きます。既存のファイルやフォルダーは上書きしません。

ファイルエクスプローラーで複数の Markdown ノートを選択し、右クリックして「**選択したノートを 1 つの Word 文書にまとめる**」を選びます。テンプレートと出力先フォルダーを選択すると、ノートが 1 つでも複数でも、まず DocWen が本文を解析し、テンプレートに必要な画像とリンクを特定します。Assistant が参照先を照合した後、ノートの順序、外部画像の数、警告を確認してください。確定すると DocWen が 1 つの DOCX ファイルを作成します。

順序は Obsidian が決めます。変更するにはキャンセルしてノートを選び直してください。テンプレートのフィールドには最初のノートの値だけを使います。各ノートの値を残すには個別にエクスポートしてください。

## スクリーンショット

デスクトップ画面の例です。校正にはサンプルノートを使用しています。

### 校正サイドバー

行またはルールごとに問題を確認し、ノートを書き換えずに対応するソース範囲へ戻れます。

![DocWen 校正サイドバー](../assets/docwen-assistant-proofread-en.png)

### 校正設定

ここに示した**校正**タブでチェック項目を選びます。DocWen のインストール先の選択と接続確認は、別の**一般**タブにあります。

![校正設定](../assets/docwen-assistant-settings-en.png)

### ファイルのエクスポート

出力形式と設定を確認して、保存先を選びます。

![DocWen Assistant の機能別エクスポート](../assets/docwen-assistant-export-en.png)

## 設定

Word に出力する前に、**DocWen → 設定 → Markdown を解析**で必要な**入力拡張**を有効にしてください。新規インストールでは無効です。Obsidian 用の入力プリセットも利用できます。

| ノートの内容・操作 | DocWen の設定 |
| --- | --- |
| Structural Tables の結合セル | Structural Tables の入力拡張 |
| Number Suite のキャプション・相互参照 | キャプションと参照の入力拡張 |
| H7–H9 見出し・型付き文末脚注 | 対応する見出し・脚注の入力拡張 |
| Word から拡張 Markdown に戻す | **設定 → Markdown を生成**: 対応する出力拡張 |

Number Suite が未インストールでも、Word 出力は Markdown 内の対応構文を読み取れます。出力の番号は DocWen の設定に従い、Number Suite の表示だけの番号はコピーしません。見出し番号の追加・削除コマンドは元のノートを変更しますが、エクスポートは変更しません。

設定は「一般」「Markdown に変換」「Word に変換」「校正」の 4 つのタブに分かれています。各タブに関連する説明が表示されます。表示言語は既定で Obsidian に従い、「一般」から変更できます。矢印キーや Home/End キーでもタブを切り替えられます。

表示言語で変わるのは Assistant 自身の文言とレイアウトだけです。変換言語、テンプレート、OCR はタスクのオプションと DocWen の設定で管理します。

DocWen の更新後に目的の形式が見つからない場合は、コマンドパレットで「DocWen 接続を確認」を実行し、サイドバーの「操作」領域で「利用可能なエクスポート形式を更新」を選びます。現在のファイルで使える形式が再読み込みされます。

## 制限

- Markdown を Word に書き出す際は PNG、JPEG、GIF、BMP、WebP の画像を使用できます。SVG や ICO を埋め込むと書き出しが停止します。画像の合計は 6 MB（6,000,000 バイト）までです。同じ画像を何度使っても一度だけ数えます。
- 処理中にファイルが変更された場合は、現在のファイルを確認してからやり直してください。書き込み結果を確認できなかったという通知が出た場合は、再試行する前に、選んだ出力フォルダーにファイルができているか確認してください。

Word への変換と再変換は、元の Markdown の完全なバックアップにはなりません。対応する表示内容は変換できますが、未対応の構文、埋め込みノートの展開、一部のレイアウトは保持されないことがあります。元のノートを残し、再変換後の内容を確認してください。

## プライバシーとセキュリティ

文書は自分のコンピューターで処理されます。エクスポート、校正、見出し番号付けでは、プラグインが選択したファイルの一時コピーをローカルの DocWen に渡します。ノートに対応するエディターが一つだけ開いている場合は、未保存の編集内容もコピーに含まれます。ノートが明示的に参照する画像だけを含め、Vault 全体から無関係なファイルを探したり、文書をアップロードしたりしません。

利用できるエクスポート形式を調べるときは、保存済みファイルの一時コピーを確認します。**DocWen で開く**を選ぶと、プラグインは元ファイルのローカルパスを DocWen のデスクトップアプリに渡します。

エクスポート先は自分で選びます。校正はノートを変更しません。見出し番号は元のノートの場所と本文が変わっていない場合だけ書き戻します。処理中に名前を変えたりファイルを置き換えたりした場合は、現在のノートでもう一度実行してください。Store のインストール先はプラグイン設定に保存しません。開発者向けの詳細は[連携仕様](../cli-integration.md)を参照してください。

## ほかのプラグインとの連携

<details>
<summary>どの操作でノートの内容が変わりますか？</summary>

| プロジェクトと使い方 | 表示・元のノートの編集・出力 |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.ja-JP.md) | 変換後のファイルを生成します。入力拡張が元の構文を解釈し、エクスポート設定が出力内容と番号を決めます。 |
| [DocWen Assistant](../product-requirements.md) | エクスポートは別の出力を保存し、校正は読み取りのみです。見出し番号の操作を実行すると、元の Markdown を編集します。 |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.ja-JP.md) | カレンダーとタスクの表示はインデックスを参照します。完了状態や日付の変更は元の Markdown に書き込み、作成操作はノートを追加します。 |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.ja-JP.md) | 候補の設定はメニューを変えます。値の並べ替えや移動は対象の YAML リストを編集し、文字列以外の値を文字列に変える場合があります。 |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.ja.md) | ルールは分析結果を絞り込み、分析に含めるグラフの接続を変えます。ノート内のリンクは書き換えません。 |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.ja.md) | ビューはノード構造を表示します。作成・移動・名前変更・結合・削除は、ノート、フォルダー、構造を表すプロパティを変更します。 |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.ja.md) | 仮想番号は表示に反映されます。ノートごとの設定はプロパティを保存し、番号の書き込み・削除・振り直しは見出しのテキストを変更します。 |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.ja.md) | 表の閲覧と外観のサンプルはノートを編集しません。表の編集は Markdown に書き込み、Base への変換はレコードファイルを作成します。 |

</details>

## 開発

Node.js 24.19.0 と npm 11.17.0 を使用します。`npm ci`、`npm run check`、`npm run release` を実行します。ソースは `src/`、テストは `tests/` にあり、`dist/` と `release/` の生成物はソースではありません。

安定版文書：[製品要件](../product-requirements.md) · [UX 仕様](../ux-spec.md) · [アーキテクチャ](../architecture.md) · [テスト戦略](../testing-strategy.md)

リポジトリ運営：[変更履歴](../../CHANGELOG.md) · [コントリビューションガイド](../../CONTRIBUTING.md) · [セキュリティ](../../SECURITY.md)

## サポート

Obsidian 内では、**一般 → ヘルプ**から**使い方ガイド**または**問題を報告**を開けます。

- 質問、不具合の報告、提案には [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) をご利用ください。
- Obsidian 外の変換、OCR、校正、CLI の動作は [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues) で報告してください。
- 脆弱性や機密性の高いセキュリティ上の問題は、[GitHub の非公開報告フォーム](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new) からのみご報告ください。
- プルリクエストを送信できるのは、リポジトリの所有者と招待された共同作業者のみです。

公開前に、文書の機密内容、ファイルと Vault のパス、CLI ログ、実行ファイルの場所、認証情報を削除してください。

## ライセンス

MIT © ZhengYX
