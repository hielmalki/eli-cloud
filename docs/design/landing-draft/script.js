const boardPanel = document.querySelector('#board-panel');
const sharePanel = document.querySelector('#share-panel');
const shareButton = document.querySelector('#open-share');
const backButton = document.querySelector('#back-to-app');
const shareForm = document.querySelector('#share-form');
const emailField = document.querySelector('#demo-email');
const feedback = document.querySelector('#share-feedback');
const invitedEmails = new Set(['jamie@studio.example', 'alex@studio.example']);

function showBoard() {
  sharePanel.hidden = true;
  boardPanel.hidden = false;
  shareButton.focus();
}

shareButton.addEventListener('click', () => {
  boardPanel.hidden = true;
  sharePanel.hidden = false;
  backButton.focus();
});

backButton.addEventListener('click', showBoard);
document.querySelector('[data-preview="board"]').addEventListener('click', showBoard);

document.querySelector('#explore-demo').addEventListener('click', () => {
  sharePanel.hidden = true;
  boardPanel.hidden = false;
});

document.querySelectorAll('.task-toggle').forEach(button => {
  button.addEventListener('click', () => {
    const isReady = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(isReady));
    button.textContent = isReady ? '✓ Ready' : 'Mark ready';
    button.closest('.task-card').classList.toggle('completed', isReady);
    const newlyReady = document.querySelectorAll('.task-toggle[aria-pressed="true"]').length;
    document.querySelector('#done-count').textContent = String(2 + newlyReady);
  });
});

shareForm.addEventListener('submit', event => {
  event.preventDefault();
  const email = emailField.value.trim().toLowerCase();

  if (invitedEmails.has(email)) {
    feedback.textContent = 'This person is already in the sample access list.';
    return;
  }

  if (invitedEmails.size >= 6) {
    feedback.textContent = 'That’s the demo limit. Reload the page to start fresh.';
    return;
  }

  const person = document.createElement('div');
  person.className = 'person';
  const avatar = document.createElement('span');
  avatar.className = 'avatar peach';
  avatar.textContent = email.slice(0, 2).toUpperCase();
  const identity = document.createElement('span');
  identity.textContent = email;
  const note = document.createElement('small');
  note.textContent = 'Demo guest';
  identity.append(note);
  const role = document.createElement('span');
  role.className = 'person-role';
  role.textContent = 'Can open';
  person.append(avatar, identity, role);
  document.querySelector('#people-list').append(person);
  invitedEmails.add(email);
  feedback.textContent = 'Added to the sample list. No invitation was sent.';
  emailField.value = '';
  emailField.focus();
});
