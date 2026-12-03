# Migrar o coletor para o contrato do snapshot

Este guia é para um agente que trabalha na máquina onde roda o coletor local, o programa que
escreve o arquivo de snapshot que o Houston lê em `snapshotPath`. O contrato desse arquivo é
[snapshot-format.md](snapshot-format.md). O coletor é código local e não faz parte deste
repositório. O Houston roda na mesma máquina como serviço de login, como descreve
[macos-setup.md](macos-setup.md).

As telas de trabalho do Houston leem o arquivo seguindo o contrato. Quatro tarefas do tracker só
podem ser feitas nessa máquina, todas no coletor; a lista e a ordem estão em
[As tarefas, nesta ordem](#as-tarefas-nesta-ordem).

## Onde abrir o agente

No diretório do coletor, não no checkout do Houston. O `AGENTS.md` do checkout descreve o trabalho
no próprio Houston (pegar, fechar e fazer merge de tarefas) e nada dele vale nessa máquina. Os
arquivos do Houston são lidos pelo caminho.

## Regras que valem para tudo

1. **O checkout do Houston nessa máquina só recebe pull.** Nada de commit, push ou edição nele, e
   nenhum comando `br` que escreva (`create`, `update`, `close`, `sync`). Saídas e arquivos de
   trabalho ficam fora do checkout. Nenhuma tarefa é fechada ali: o relatório volta para a máquina
   que mantém o tracker, e a tarefa é fechada lá.
2. **Nada dessa máquina entra no repositório do Houston nem no tracker dele.** Nenhum número real
   de ticket, host, repositório, nome de serviço ou de time, pessoa, header, texto de erro ou
   screenshot. Todo relatório usa só nomes de campo do contrato, contagens e palavras genéricas,
   porque o conteúdo dele acaba neste repositório, que é público. Um identificador interno,
   encontrado no código do coletor ou no arquivo atual, é descrito pela função que cumpre, nunca
   pelo nome.
3. **As mudanças acontecem só no coletor**, seguindo as convenções dele. Antes de mexer, garanta
   que dá para voltar: se o coletor não está em git, faça um commit inicial ou uma cópia.
4. **O contrato não muda; o coletor se adapta a ele.** Se o código do coletor mostrar que um campo
   do contrato não existe ou não pode ser obtido, não invente valor nem nome: pare e diga o que
   falta, em palavras genéricas.
5. **O token de coleta nunca aparece** no terminal, num log, num relatório ou numa resposta.
6. Responda na língua em que o usuário escreve.

## Preparação, antes da primeira tarefa

1. Confira que o Houston está atualizado: `scripts/update.sh`, rodado no checkout, como diz a
   seção "Updating" de [macos-setup.md](macos-setup.md). Depois confira o serviço pela seção
   "Verify the service".
2. Leia [snapshot-format.md](snapshot-format.md) inteiro, campo a campo, e em
   [macos-setup.md](macos-setup.md) as seções "Collector address", "Collection token" e
   "The snapshot file".
3. Rode `node scripts/check-snapshot-contract.mjs <arquivo>` no arquivo de snapshot atual (o
   caminho é o valor de `snapshotPath` no `config.json` do Houston) e guarde a saída fora do
   checkout: ela é o "antes". O script imprime só nomes e contagens.
4. Crie o token `workDashboardToken` como descreve "Make and keep it", na seção
   "Collection token": o comando grava o token no `config.json` sem mostrá-lo e reinicia o
   Houston. Ao levar o mesmo valor para a configuração do coletor, leia-o do arquivo direto para
   lá, sem imprimir. Confira também que `workDashboardUrl` aponta para o coletor em `127.0.0.1`
   (seção "Collector address").

## As tarefas, nesta ordem

Cada tarefa traz especificação, critérios de aceite e testes; leia cada uma inteira antes de
começar. No checkout do Houston, com o `br` instalado: `br show hou-0cn.35`. Sem ele:

```bash
jq -r 'select(.id=="hou-0cn.35") | .description' .beads/issues.jsonl
```

1. **`hou-0cn.35`**: o coletor passa a aceitar as chamadas de coleta do Houston quando elas trazem
   o header `X-Houston-Token` com o token configurado, e continua recusando todo o resto. É
   pequena e prova o token de ponta a ponta antes da maior.
2. **`hou-0cn.34`**: a exportação do coletor passa a seguir o contrato. A "Rules table I" da
   tarefa lista cada renomeação e cada formato. É a maior das quatro.
3. **`hou-0cn.37`**: com as duas anteriores prontas, aperte "Atualizar dados" uma vez no Houston,
   espere a coleta terminar e abra uma vez cada uma das dez páginas: Início, Madrugada e as oito
   de trabalho (Incidentes, Aprovações, CHGs, Work tracker, Preparar item, Esteira, Carga diária e
   Observabilidade). Para cada página, diga "como esperado" ou o que difere, em palavras
   genéricas.
4. **`hou-0cn.36`** (a série de 24 horas por serviço): fica para depois. Não comece sem o usuário
   pedir.

## Ao fim de cada tarefa

Pare e entregue três coisas:

- o que mudou no coletor, em palavras genéricas;
- a saída de `scripts/check-snapshot-contract.mjs` no arquivo novo, quando a tarefa mexe na
  exportação;
- cada critério de aceite da tarefa, marcado como cumprido ou não, com o motivo.

Só siga para a próxima tarefa quando o usuário disser.
