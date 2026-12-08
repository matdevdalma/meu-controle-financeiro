# Meu Controle Financeiro

Controle financeiro pessoal em linha do tempo: calendário com saldo de cada dia, contas fixas mensais, parcelamentos, projeção dos próximos meses e um **Modo Uber** para quem dirige por aplicativo.

HTML, CSS e JavaScript puros, sem framework. Funciona de dois jeitos:

A primeira tela é a página de login, com três abas:

- **Entrar**: login e senha, com "Manter conectado neste aparelho".
- **Criar conta**: só login (sem e-mail) e senha de no mínimo 8 caracteres. Depois de criar, o app já salva os dados da pessoa na conta, **criptografados de ponta a ponta** e sincronizados entre computador e celular.
- **Simulador**: o app completo com dados inventados, para conhecer. Nada é salvo.

O login usa o Firebase (passo a passo em [SETUP-FIREBASE.md](SETUP-FIREBASE.md)). Enquanto o `js/config.js` estiver vazio, só o Simulador funciona.

## Como usar

1. Abra o endereço publicado, crie sua conta (ou entre) e, se quiser só ver, use o Simulador.
2. Clique em **Saldo inicial** e informe quanto tinha na conta na manhã de um dia (ex.: hoje).
3. Cadastre as **contas fixas** (aluguel, internet...) e os **parcelamentos** (informe "parcela nº X cai no mês Y" que o app calcula o resto).
4. Lance os avulsos do dia a dia. Os lançamentos de hoje para trás entram como pagos.
5. Marque ✓ quando pagar/receber. Conta de valor variável (luz, água): **Este mês** → valor só deste mês.

## Modo Uber (liga/desliga no topo)

- **Desligado** (pessoa comum): a aba Hoje mostra **"Quanto posso gastar hoje"**, o que sobra no mês dividido pelos dias restantes.
- **Ligado** (motorista):
  - **Fechar o dia**: só *Entrou* (o que caiu, já sem pedágio e lanche) e *Saiu* (combustível) do dia inteiro, somando todos os apps. Km, horas e data são opcionais. É um fechamento por dia: fechar de novo substitui o anterior.
  - **Plano, de meta em meta**: parte do que você tem em caixa hoje e segue o saldo dia a dia. A cada conta que o saldo não cobre, divide o que falta pelos dias de trabalho até ela (semana de 6 dias, folga no domingo, ajustável). Depois dela, o ritmo muda para a próxima meta. A última meta do mês é o **Guardar**.
  - **Guardar**: conta fixa de verdade (R$ 1.000 por padrão, ajustável no card da meta) no último dia de cada mês. Sai do saldo, aparece em Contas e no calendário, e dá para marcar ✓ quando guardar.
  - **Simulação**: cada dia de trabalho futuro recebe esse valor como *ganho simulado* em **valor bruto** (o combustível sai dele; a conta do combustível fica com você). Aparece numa cor própria (verde-água, tracejado, com ≈) no calendário, na linha do tempo, nos gráficos, no resumo e na projeção. O botão **Simulação** liga e desliga.
  - **Aba Uber**: lucro, entrou, saiu, R$/km e R$/hora; lucro por semana; lucro médio por dia da semana; e a **entrada e saída de cada dia** do período (dia fechado, folga, não fechado ou meta simulada).

## Abas

- **Hoje**: cartão com o saldo, meta/limite do dia, fechar o dia, alerta dos próximos 7 dias.
- **Mês**: gráfico do saldo dia a dia, calendário, painel do dia, linha do tempo e categorias.
- **Uber**: só com o Modo Uber ligado.
- **Futuro**: gráfico e lista de 12 meses, saldo simulado ("e se eu lucrar R$ X por mês?") e quando cada parcela libera dinheiro.
- **Contas**: contas fixas e parcelamentos.

Atalhos: `N` novo lançamento · `Alt + ←/→` muda o mês.

## Regras que deixam a conta certa

- Dinheiro em **centavos inteiros**: nada de erro de arredondamento.
- Contas fixas e parcelas **geram** as ocorrências de cada mês (nenhum mês é copiado).
- Mudar uma conta fixa **a partir de um mês** encerra a versão antiga e cria uma nova: o passado não muda.
- Dia 31 em mês curto cai no último dia do mês.
- O saldo começa no **saldo inicial**; o que vem antes dessa data não entra.

## Segurança (modo online)

- Uma chave aleatória **AES-256-GCM** criada no navegador tranca os dados. O servidor recebe só o bloco já criptografado.
- Essa chave é guardada trancada pela **senha** (PBKDF2-SHA256, 600 mil rodadas) e pela **chave de recuperação** (mostrada uma vez no cadastro).
- Conta sem e-mail: o login vira um endereço interno (`login@usuarios.mcf.app`) que nunca recebe mensagem, só para o Firebase aceitar.
- Esqueceu a senha? Não há link por e-mail: o administrador define uma senha nova no Firebase e, ao entrar, a chave de recuperação reabre os dados. **Sem senha e sem chave de recuperação, ninguém recupera os dados**, nem o dono do app.
- Regras do banco (`firestore.rules`): cada um só lê/grava o próprio documento.
- Cabeçalhos de segurança (CSP sem scripts externos, anti-iframe, HTTPS) no `firebase.json`.
- Limite honesto: num app web, você confia no código que o site entrega. Por isso o deploy deve sair só deste repositório revisado.

## Instalar no celular (PWA)

O app vira ícone na tela inicial e abre sem internet, mas para isso precisa estar num endereço **https** (abrir o arquivo direto não instala).
Com o Firebase, o próprio `firebase deploy` já publica em https.
No celular: abrir o endereço no Chrome → menu ⋮ → "Instalar app" / "Adicionar à tela inicial".

No modo online, celular e computador sincronizam pela conta. No modo local cada aparelho tem seus dados (use Exportar/Restaurar backup).
Ao mudar algum arquivo do app, aumente a versão `CACHE` no `sw.js` para o celular baixar a versão nova.

## Privacidade e backup

No modo local os dados ficam **só no localStorage deste navegador**; limpar os dados do navegador apaga tudo. No online ficam criptografados na conta.
Use **Exportar backup** com frequência e guarde o `.json` fora do computador.
Os backups (`meu-controle-financeiro-backup-*.json`) e a chave de recuperação baixada estão no `.gitignore`: **nunca suba seus dados reais para o GitHub.**

## Estrutura

```
index.html        estrutura da página e diálogos
privacidade.html  política de privacidade (LGPD)
css/style.css     tema escuro fintech
js/config.js      apiKey/projectId do Firebase (vazio = modo local)
js/money.js       converter e formatar dinheiro (centavos)
js/engine.js      motor financeiro: funções puras, testáveis
js/vault.js       criptografia ponta a ponta (WebCrypto)
js/cloud.js       login e banco do Firebase via REST
js/storage.js     localStorage + exportar/importar backup
js/charts.js      gráficos SVG (linha e barras) com dica ao passar o mouse
js/app.js         tela: abas, desenho e cliques
js/account.js     entrada: telas de login, cofre, sincronização
firestore.rules + firebase.json         regras do banco e cabeçalhos do site
manifest.webmanifest + sw.js + icons/   app instalável e offline
tests/            node --test tests/engine.test.js tests/vault.test.js
```
