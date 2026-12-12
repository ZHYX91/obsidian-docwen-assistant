# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

O DocWen Assistant conecta o Obsidian a uma instalação local do [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.pt-BR.md). Requer Windows ou Linux, Obsidian 1.12.7 ou superior e uma versão estável do DocWen 0.23.0 (Windows) / 0.17.0 (Linux) ou posterior.

> **O DocWen é obrigatório.** Instale uma versão compatível pela [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) ou extraia totalmente o ZIP portátil disponível em [DocWen Releases](https://github.com/ZHYX91/docwen/releases).

## Requisitos e compatibilidade

Use o Obsidian Desktop 1.12.7 ou mais recente no Windows ou Linux. No Linux, toda exportação exige x64 e um sistema de arquivos que permita criar o resultado com segurança, mesmo para um único arquivo do Word ou Excel.

No Windows, a instalação da Store é detectada pelo alias `docwen.exe`. Para a seleção manual, escolha a pasta extraída ou um executável (`DocWen.exe` / `DocWenCLI.exe` no Windows, `DocWen` / `DocWenCLI` no Linux). Se a verificação da conexão pedir uma atualização, atualize o DocWen e tente novamente. O aplicativo de desktop do DocWen também pode ser aberto separadamente.

**A exportação de Markdown para o Word exige o Machine 2.1.** Mesmo que a conexão funcione, pode ser necessário atualizar o DocWen. Se aparecer um aviso, atualize o DocWen e tente novamente.

## Instalação

### Instalar o DocWen e o plugin

1. No Windows, instale uma versão compatível do DocWen 0.23.0 ou posterior pela [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), ou extraia o pacote Windows de [DocWen Releases](https://github.com/ZHYX91/docwen/releases). No Linux x64, extraia por completo o pacote Linux da mesma página.
2. Nas configurações do Obsidian, abra **Plugins não oficiais → Procurar**, procure DocWen Assistant e escolha **Instalar**. Para a instalação manual, baixe `docwen-assistant-x.y.z.zip` nas [versões do plugin](https://github.com/ZHYX91/obsidian-docwen-assistant/releases) e copie `main.js`, `manifest.json` e `styles.css` para `<Vault>/.obsidian/plugins/docwen-assistant/`.
3. Após a instalação manual, reinicie o Obsidian. Ative o DocWen Assistant em **Plugins não oficiais**.
4. A versão Windows da Store pode ser detectada automaticamente. No Windows portátil ou Linux, abra **Configurações → DocWen Assistant → Geral**, escolha **Escolher instalação manualmente** e selecione a pasta extraída ou o executável.

**Exporte sua primeira nota para Word.** Abra uma nota Markdown e a barra lateral do assistente. Escolha **Exportar para Word**, selecione uma pasta e confirme a exportação. Abra o DOCX nessa pasta. A nota original é preservada.

### Manter configurações ao atualizar

Na atualização manual, substitua apenas `main.js`, `manifest.json` e `styles.css`. Mantenha `data.json` para preservar suas configurações; apague-o somente para redefini-las. Mantenha o nome de pasta `docwen-assistant`.

A inicialização mantém as configurações intactas. Antes de salvar alterações nas configurações antigas pela primeira vez, o Assistant verifica uma cópia de recuperação deste cofre no dispositivo. Se não conseguir salvar, mantenha o arquivo atual e siga as [instruções de recuperação](../architecture.md#settings-upgrades-and-recovery).

## Recursos

O plugin abre arquivos no DocWen, exporta Word/Excel/Markdown para um destino escolhido, gerencia numeração de títulos Markdown, revisa Markdown e oferece **Verificar conexão com o DocWen**.

## Uso

**Os comandos dependem do arquivo aberto.** A conversão só aparece quando o conteúdo e o DocWen conectado oferecem a capacidade correspondente. A exportação salva uma saída separada; a revisão não altera a nota. **Adicionar ou remover números de títulos altera o Markdown.** Antes da gravação, o conteúdo atual do editor, incluindo alterações não salvas, ou o arquivo salvo é conferido. Se houver vários editores ambíguos para o mesmo arquivo, a operação é interrompida.

Clique no ícone ou execute **Abrir a barra lateral do DocWen Assistant** para abrir ou focar a barra. Ela abre mesmo sem um arquivo aberto ou sem o DocWen configurado.

A barra mostra as ações acima da revisão em uma única página:

- **Ações** oferece os formatos de exportação aceitos pelo arquivo e pelo DocWen, além de **Abrir DocWen** e **Abrir no DocWen**. Os botões ficam em duas colunas quando há espaço e em uma quando a barra é estreita. Sem arquivo local, as ações de arquivo ficam desativadas; abrir o DocWen continua disponível.
- **Revisão** acompanha a nota Markdown atual. Escolha **Revisar** ou **Revisar novamente** para iniciar uma revisão; durante a execução, o mesmo lugar permite cancelar. O controle de ordenação fica ao lado. Outros tipos de arquivo não podem ser revisados.

Trocar de nota atualiza a exibição sem iniciar outra revisão. Um resultado anterior só é reutilizado quando o texto atual, incluindo alterações não salvas, e as opções de revisão conhecidas continuam iguais. Caso contrário, a barra informa que a nota ainda não foi revisada ou precisa de outra revisão. Um resultado atrasado de outra nota não substitui a exibição atual.

Os resultados recentes ficam em um cache de memória limitado para este cofre. Fechar e reabrir a barra pode recuperá-los; recarregar o plugin ou reiniciar o Obsidian os limpa. Eles não são salvos nas notas nem em `data.json`. Fechar a barra cancela a revisão em andamento nela. Se você alterar dicionários ou configurações do DocWen fora do Assistant, escolha **Revisar novamente**; essas mudanças nem sempre podem ser detectadas automaticamente.

Clique com o botão direito em um arquivo e abra **DocWen** para ver as opções disponíveis de exportação, revisão e numeração de títulos. Na paleta de comandos, escolha **Verificar conexão com o DocWen**. Também é possível iniciar o DocWen por ali sem abrir um arquivo.

Escolha um modelo ou uma predefinição de conversão, se houver, e depois a pasta de saída. Confira a origem, o formato, o destino e as opções e clique em **Exportar**. A janela usa as configurações capturadas para essa tarefa; cancelar não inicia a conversão. Um único DOCX ou XLSX é salvo diretamente na pasta escolhida quando o DocWen retorna um arquivo. Markdown e saídas agrupadas mantêm sua própria pasta com imagens e anexos. Ao concluir, clique em **Abrir pasta do resultado** na notificação. Essa ação abre a pasta que contém a saída. Arquivos e pastas existentes não são substituídos.

No explorador de arquivos, selecione várias notas Markdown, clique com o botão direito e escolha **Combinar as notas selecionadas em um documento do Word**. Escolha um modelo e uma pasta de destino. Ao exportar uma ou mais notas, o DocWen primeiro identifica as imagens e os links necessários para o modelo. O Assistant verifica as referências. Confira a ordem das notas, a quantidade de imagens externas e os avisos. Após a confirmação, o DocWen cria um único arquivo DOCX.

O Obsidian define a ordem. Para alterá-la, cancele e selecione as notas novamente. Somente a primeira nota preenche os campos do modelo. Exporte as notas separadamente para manter os campos de cada uma.

## Capturas de tela

Exemplos da interface no computador. A revisão usa uma nota de teste.

### Barra lateral de revisão

Revise problemas por linha ou regra e volte ao trecho correspondente da origem sem reescrever a nota.

![Barra lateral de revisão do DocWen](../assets/docwen-assistant-proofread-en.png)

### Configurações de revisão

Escolha as verificações na aba **Revisão** mostrada aqui. A seleção da instalação do DocWen e a verificação da conexão ficam na aba separada **Geral**.

![Configurações de revisão](../assets/docwen-assistant-settings-en.png)

### Exportar arquivos

Escolha o formato de saída, confira as opções e indique onde salvar o resultado.

![Exportação do DocWen Assistant orientada por recursos](../assets/docwen-assistant-export-en.png)

## Configurações

Antes de exportar para Word, ative as **extensões de entrada** necessárias em **DocWen → Configurações → Interpretar Markdown**. Elas vêm desativadas em uma nova instalação; a predefinição de entrada do Obsidian ativa o grupo correspondente.

| Conteúdo ou tarefa | Configuração no DocWen |
| --- | --- |
| Células mescladas do Structural Tables | Extensão de entrada Structural Tables |
| Legendas e referências do Number Suite | Extensão de entrada de legendas e referências |
| Títulos H7–H9 / notas finais tipadas | Extensões de entrada correspondentes |
| Word para Markdown estendido | **Configurações → Gerar Markdown**: Extensões de saída correspondentes |

A exportação para Word lê a sintaxe do Number Suite mesmo sem o plugin instalado. Os números exportados seguem as opções do DocWen, não os números que o Number Suite apenas exibe. Os comandos separados de adicionar ou remover números de títulos alteram a nota de origem; a exportação não altera.

As configurações estão divididas em quatro abas: Geral, Exportar para Markdown, Exportar para Word e Revisão. As explicações ficam junto das opções correspondentes. O idioma segue o Obsidian por padrão e pode ser escolhido nas configurações gerais. Use as setas ou as teclas Início/Fim para mudar de aba.

O idioma da interface altera apenas os textos e o layout do Assistant. O idioma de conversão, os modelos e o OCR são controlados pelas opções da tarefa e pelas configurações do DocWen.

Se um formato não aparecer após atualizar o DocWen, execute **Verificar conexão com o DocWen** na paleta de comandos. Na área **Ações** da barra lateral, escolha **Atualizar formatos de exportação disponíveis** para recarregar os formatos do arquivo atual.

## Limitações

- Para exportar do Markdown para o Word, use imagens PNG, JPEG, GIF, BMP ou WebP. Uma imagem SVG ou ICO incorporada interrompe a exportação. O limite total é de 6 MB (6.000.000 de bytes). Cada imagem conta uma vez, mesmo se for usada em vários lugares.
- Se o arquivo mudar durante o processamento, confira o arquivo atual antes de começar de novo. Se o aviso informar que não foi possível confirmar a gravação, verifique se o arquivo já existe na pasta de saída escolhida antes de tentar outra vez.

Converter para Word e voltar não substitui uma cópia do Markdown original. O conteúdo visível compatível pode ser reconvertido, mas algumas sintaxes, notas incorporadas e detalhes de layout podem se perder. Guarde a nota original e confira o documento reconvertido.

## Privacidade e segurança

Seus documentos ficam no seu computador. Para exportar, revisar ou numerar títulos, o plugin fornece ao DocWen local uma cópia temporária do arquivo selecionado. Se a nota estiver aberta em um único editor, a cópia inclui as alterações não salvas. O plugin inclui as imagens referenciadas pela nota; não procura arquivos sem relação em todo o Vault nem envia documentos à Internet.

Para identificar os formatos de exportação disponíveis, o plugin verifica uma cópia temporária do arquivo salvo. Ao escolher **Abrir no DocWen**, o plugin passa o caminho local do arquivo original ao aplicativo de desktop do DocWen.

A exportação grava na pasta escolhida e a revisão não modifica a nota. A numeração de títulos só é aplicada enquanto a nota original continua no mesmo local e seu texto não mudou. Se a nota for renomeada ou substituída durante o processamento, execute a ação novamente na nota atual. O caminho de instalação da Store não é salvo nas configurações do plugin. Veja a [especificação de integração](../cli-integration.md) para detalhes técnicos.

## Uso com outros plugins

<details>
<summary>Quais ações desses plugins alteram minhas notas?</summary>

| Projeto e guia | Exibição, origem e saída |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.pt-BR.md) | Cria os arquivos convertidos. As extensões de entrada interpretam a sintaxe original; as configurações de exportação definem a saída e sua numeração. |
| [DocWen Assistant](../product-requirements.md) | A exportação salva uma saída separada; a revisão apenas lê. As ações explícitas de numeração de títulos editam o Markdown original. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.pt-BR.md) | As visualizações do calendário e das tarefas leem o índice. Alterar a conclusão ou a data de uma tarefa modifica seu Markdown original; as ações de criação adicionam notas. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.pt-BR.md) | As configurações de sugestões mudam os menus. Reordenar ou mover valores edita as listas YAML envolvidas e pode converter valores não textuais em strings. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.pt-BR.md) | As regras filtram os resultados da análise ou definem quais conexões do grafo contam. Elas não reescrevem os links nas notas. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.pt-BR.md) | As visualizações mostram a estrutura dos nós. Criar, mover, renomear, mesclar e excluir altera notas, pastas ou propriedades estruturais. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.pt-BR.md) | Os números virtuais mudam a exibição. As configurações por nota salvam propriedades; escrever, remover ou renumerar altera o texto dos títulos. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.pt-BR.md) | Visualizar tabelas e a amostra de aparência não edita notas. Editar tabelas grava Markdown; a conversão para Base cria arquivos de registros. |

</details>

## Desenvolvimento

Use Node.js 24.19.0 e npm 11.17.0. Execute `npm ci`, `npm run check` e `npm run release`. O código-fonte fica em `src/`, os testes em `tests/`; os arquivos gerados em `dist/` e `release/` não são código-fonte.

Documentos estáveis: [Requisitos do produto](../product-requirements.md) · [Especificação de UX](../ux-spec.md) · [Arquitetura](../architecture.md) · [Estratégia de testes](../testing-strategy.md)

Governança do repositório: [Registro de alterações](../../CHANGELOG.md) · [Como contribuir](../../CONTRIBUTING.md) · [Segurança](../../SECURITY.md)

## Suporte

No Obsidian, abra **Geral → Ajuda** e escolha **Guia de uso** ou **Relatar um problema**.

- Use [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) para dúvidas, relatos de erros e sugestões.
- Para conversão, OCR, revisão ou comportamento da CLI fora do Obsidian, use [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues).
- Informe vulnerabilidades e questões de segurança confidenciais somente pelo [formulário privado do GitHub](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new).
- Somente o proprietário do repositório e os colaboradores convidados podem enviar pull requests.

Antes de publicar, remova conteúdo privado de documentos, caminhos de arquivos e Vault, logs da CLI, locais de executáveis e credenciais.

## Licença

MIT © ZhengYX
