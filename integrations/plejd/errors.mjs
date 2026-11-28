export class PlejdError extends Error {
  constructor(message, {code = 'PLEJD_ERROR', cause} = {}) {
    super(message, cause ? {cause} : undefined);
    this.name = 'PlejdError';
    this.code = code;
  }
}
export class PlejdAuthError extends PlejdError {
  constructor(message = 'Plejd authentication was rejected.', options = {}) {
    super(message, {code: 'PLEJD_AUTH_REJECTED', ...options});
    this.name = 'PlejdAuthError';
  }
}
export class PlejdCloudError extends PlejdError {
  constructor(message = 'Plejd cloud request failed.', options = {}) {
    super(message, {code: 'PLEJD_CLOUD_ERROR', ...options});
    this.name = 'PlejdCloudError';
  }
}
export class PlejdProtocolError extends PlejdError {
  constructor(message = 'Plejd gateway message was invalid.', options = {}) {
    super(message, {code: 'PLEJD_PROTOCOL_ERROR', ...options});
    this.name = 'PlejdProtocolError';
  }
}
