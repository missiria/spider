/** 10+ chars with a letter and a digit; 72 = bcrypt's input limit */
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{10,72}$/;
export const PASSWORD_MESSAGE =
  'Password must be 10 to 72 characters with at least one letter and one digit';
