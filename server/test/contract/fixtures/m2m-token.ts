/**
 * The fixed M2M token of the contract server: a test value used nowhere else. The global setup
 * configures the server with the hash, the F28 rows send the token. The pair was made by one
 * generator run, so neither half can be changed alone.
 */
export const CONTRACT_M2M_TOKEN_ID = '9ec3a322';

export const CONTRACT_M2M_TOKEN =
  'lhm_9ec3a322-1ga6tsyvpkqgdxy7qkh4sit5cc-yolw2wzw0mp4tq46os8jwivax8';

export const CONTRACT_M2M_TOKEN_HASH =
  'v1.9ec3a322.c419addbbd9b4f5665aa884898f9e7cc.2a790bf01b88bef0074136d9cd2e77e58b670cbb9d132dda9b3cd13b3ee9bfaa.JGFyZ29uMmlkJHY9MTkkbT0xOSx0PTIscD0xJGUyZE16bDZrcGF5WGNzWGVLcXQyeHckTHZMclArMFNVUEdrOFptMk1Jb1U3RTErNWo3aTJueTA4cXJYNzJCUWZMYw';

/** `API_KEY_FAIL_LIMIT` of the contract server: failed tokens per source before the answer is 429. */
export const CONTRACT_KEY_FAIL_LIMIT = 30;
