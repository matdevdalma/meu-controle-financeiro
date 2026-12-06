# Colocar o Meu Controle Financeiro online (Firebase)

Tudo no plano gratuito (Spark). Tempo: uns 20 minutos.

> Sem configurar nada, o app funciona em **modo local** (dados só no aparelho).
> Estes passos ligam o cadastro, o login e a sincronização criptografada.

## 1. Criar o projeto

1. Acesse <https://console.firebase.google.com> e clique em **Adicionar projeto**.
2. Dê um nome (ex.: `meu-controle-financeiro`). Pode desligar o Google Analytics.

## 2. Ligar o login por e-mail e senha

1. Menu **Build → Authentication → Começar**.
2. Aba **Sign-in method → E-mail/senha → Ativar** (deixe "link de e-mail" desligado) → Salvar.
3. Aba **Settings**:
   - **User actions → Email enumeration protection**: ligado (impede descobrir quais e-mails têm conta).
   - **Password policy**: exigir no mínimo 10 caracteres (o app já pede isso; assim o servidor também exige).
   - **Authorized domains**: depois do deploy, confirme que o seu domínio `.web.app` está na lista.
4. Aba **Templates**: mude o idioma para **Português (Brasil)** nos e-mails de verificação e de redefinição de senha.

## 3. Criar o banco (Firestore)

1. Menu **Build → Firestore Database → Criar banco de dados**.
2. Escolha **modo de produção** e a região **southamerica-east1 (São Paulo)**. A região não muda depois.

## 4. Colar a configuração no app

1. **Configurações do projeto** (engrenagem) → **Seus apps** → ícone **Web `</>`** → registre o app (não precisa marcar Hosting aqui).
2. Do bloco `firebaseConfig`, copie só `apiKey` e `projectId` para o [js/config.js](js/config.js):

```js
window.APP_CONFIG = {
  firebase: {
    apiKey: 'AIza...',
    projectId: 'meu-controle-financeiro',
  },
};
```

A `apiKey` do Firebase **não é segredo**: ela só diz qual projeto usar e aparece em qualquer site feito com Firebase.
Quem protege os dados são as regras do banco e a criptografia.
**Segredo de verdade** é a chave de *conta de serviço* (`service-account.json`): nunca baixe para esta pasta, nunca suba para o GitHub.

## 5. Publicar (regras + site)

Precisa do Node.js instalado.

```bash
npm install -g firebase-tools
firebase login
cp .firebaserc.example .firebaserc     # e troque SEU-PROJETO-ID pelo id do projeto
firebase deploy
```

O deploy envia:

- **firestore.rules**: cada pessoa só lê e grava o próprio documento, e só depois de confirmar o e-mail;
- **o site** com os cabeçalhos de segurança do `firebase.json` (CSP, anti-iframe, HTTPS obrigatório).

No fim aparece o endereço, algo como `https://meu-controle-financeiro.web.app`.

> Mudou algum arquivo do app? Aumente `CACHE` no `sw.js` e rode `firebase deploy --only hosting`.

## 6. Testar

1. Abra o endereço, clique em **Criar conta**, confirme o e-mail pelo link que chegar.
2. Guarde a **chave de recuperação** que o app mostra.
3. No console: **Firestore → users → (seu id)**. Os campos `vault` e `data` devem ser só texto embaralhado: nenhum valor em reais legível.

## Opcional, mas recomendado

- **App Check** (reCAPTCHA Enterprise): dificulta robôs usando sua apiKey fora do seu site.
- **Restringir a apiKey** no Google Cloud Console → APIs e serviços → Credenciais: limite por site (seu domínio `.web.app`) e às APIs *Identity Toolkit*, *Token Service* e *Cloud Firestore*.
- **Alerta de orçamento** no Google Cloud (mesmo no plano grátis, por garantia).
- Edite o contato em [privacidade.html](privacidade.html) antes de divulgar.
