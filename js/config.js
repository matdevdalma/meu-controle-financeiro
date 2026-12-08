'use strict';
/*
 * Configuração do Firebase (passo a passo em SETUP-FIREBASE.md).
 * A apiKey do Firebase é PÚBLICA por natureza: ela só identifica o projeto.
 * Quem protege os dados são as regras do firestore.rules + a criptografia ponta a ponta.
 * Deixe vazio para usar só o modo local (sem conta, dados só no aparelho).
 */
window.APP_CONFIG = {
  firebase: {
    apiKey: 'AIzaSyATM_IDOzwbX7f6l7X6uAD2hKkFwe3QzgY',
    projectId: 'controle-financeiro-e367f',
  },
};
