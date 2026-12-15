(function () {
  'use strict';

  var form = document.getElementById('contact-form');
  if (!form) {
    return;
  }

  var status = document.getElementById('contact-status');
  var submitButton = document.getElementById('contact-submit');
  var startedAt = Date.now();

  var otherField = document.getElementById('contact-other-field');
  var corporateFields = document.getElementById('contact-corporate-fields');
  var bugFields = document.getElementById('contact-bug-fields');
  var messageField = document.getElementById('contact-message-field');
  var deadlineField = document.getElementById('contact-deadline-field');
  var emailRequired = document.getElementById('contact-email-required');

  function selectedType() {
    var checked = form.querySelector('input[name="type"]:checked');
    return checked ? checked.value : '';
  }

  function setRequired(name, required) {
    var element = form.elements[name];
    if (element) {
      element.required = required;
    }
  }

  function updateFields() {
    var type = selectedType();
    var isBug = type === 'バグについてのご報告';
    var isCorporate = type === '法人様からのお問い合わせ';

    otherField.hidden = type !== 'その他';
    corporateFields.hidden = !isCorporate;
    bugFields.hidden = !isBug;
    messageField.hidden = isBug;
    deadlineField.hidden = !isCorporate;
    emailRequired.hidden = !isCorporate;

    setRequired('email', isCorporate);
    setRequired('company', isCorporate);
    setRequired('department', isCorporate);
    setRequired('contactPerson', isCorporate);
    setRequired('message', !isBug);
    setRequired('bugContent', isBug);
    setRequired('device', isBug);
  }

  form.querySelectorAll('input[name="type"]').forEach(function (radio) {
    radio.addEventListener('change', updateFields);
  });
  updateFields();

  function showStatus(message, isSuccess) {
    status.textContent = message;
    status.className = 'contact-status ' + (isSuccess ? 'is-success' : 'is-error');
    status.hidden = false;
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();

    var endpoint = (form.dataset.endpoint || '').trim();
    if (!endpoint) {
      showStatus('現在、フォームの準備中です。時間をおいて、もう一度お試しください。', false);
      return;
    }

    var type = selectedType();
    var payload = {
      consent: form.elements.consent.checked ? form.elements.consent.value : '',
      type: type,
      typeOther: type === 'その他' ? form.elements.typeOther.value : '',
      email: form.elements.email.value,
      company: type === '法人様からのお問い合わせ' ? form.elements.company.value : '',
      department: type === '法人様からのお問い合わせ' ? form.elements.department.value : '',
      contactPerson: type === '法人様からのお問い合わせ' ? form.elements.contactPerson.value : '',
      message: type === 'バグについてのご報告' ? '' : form.elements.message.value,
      bugContent: type === 'バグについてのご報告' ? form.elements.bugContent.value : '',
      device: type === 'バグについてのご報告' ? form.elements.device.value : '',
      attachmentLink: type === 'バグについてのご報告' ? form.elements.attachmentLink.value : '',
      deadline: type === '法人様からのお問い合わせ' ? form.elements.deadline.value : '',
      website: form.elements.website.value,
      startedAt: startedAt
    };

    submitButton.disabled = true;
    submitButton.textContent = '送信中…';
    status.hidden = true;

    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(payload)
    })
      .then(function (response) {
        return response.json();
      })
      .then(function (result) {
        if (!result || !result.ok) {
          throw new Error(
            result && result.message
              ? result.message
              : '送信できませんでした。時間をおいて、もう一度お試しください。'
          );
        }

        form.reset();
        updateFields();
        startedAt = Date.now();
        showStatus('送信しました。ありがとうございます。返信までお時間をいただく場合があります。', true);
      })
      .catch(function (error) {
        showStatus(
          error && error.message
            ? error.message
            : '送信できませんでした。時間をおいて、もう一度お試しください。',
          false
        );
      })
      .finally(function () {
        submitButton.disabled = false;
        submitButton.textContent = '送信する';
      });
  });
})();
