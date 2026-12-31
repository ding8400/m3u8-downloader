use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use cipher::block_padding::Pkcs7;
use cipher::{BlockDecryptMut, KeyIvInit};

use crate::error::AppError;
use crate::parser::KeyInfo;

type Aes128CbcDec = cbc::Decryptor<aes::Aes128>;

pub fn derive_iv(key_info: &KeyInfo, media_sequence: u64) -> [u8; 16] {
    if let Some(iv) = key_info.iv {
        return iv;
    }
    (media_sequence as u128).to_be_bytes()
}

pub fn decode_data_uri(uri: &str) -> Result<Vec<u8>, AppError> {
    let rest = uri
        .strip_prefix("data:")
        .or_else(|| uri.strip_prefix("DATA:"))
        .ok_or_else(|| AppError::CryptoError(format!("无效 data URI: {uri}")))?;
    let (meta, payload) = rest
        .split_once(',')
        .ok_or_else(|| AppError::CryptoError(format!("data URI 缺少逗号分隔符: {uri}")))?;

    if meta.to_ascii_lowercase().ends_with(";base64") {
        STANDARD
            .decode(payload.trim())
            .map_err(|e| AppError::CryptoError(format!("data URI Base64 解码失败: {e}")))
    } else {
        let mut bytes = Vec::with_capacity(payload.len());
        let raw = payload.as_bytes();
        let mut i = 0;
        while i < raw.len() {
            if raw[i] == b'%' && i + 2 < raw.len() {
                let hex_pair = std::str::from_utf8(&raw[i + 1..i + 3])
                    .map_err(|_| AppError::CryptoError("无效 data URI 转义".into()))?;
                let val = u8::from_str_radix(hex_pair, 16)
                    .map_err(|_| AppError::CryptoError("无效 data URI 十六进制转义".into()))?;
                bytes.push(val);
                i += 3;
            } else {
                bytes.push(raw[i]);
                i += 1;
            }
        }
        Ok(bytes)
    }
}

pub fn decrypt_aes128_cbc(data: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, AppError> {
    if key.len() != 16 {
        return Err(AppError::CryptoError(format!(
            "AES-128 密钥长度必须为 16 字节，实际为 {}",
            key.len()
        )));
    }
    if data.is_empty() {
        return Ok(Vec::new());
    }
    if !data.len().is_multiple_of(16) {
        return Err(AppError::CryptoError(format!(
            "AES-128-CBC 密文长度必须是 16 的倍数，实际为 {}",
            data.len()
        )));
    }

    let mut buf = data.to_vec();
    let decryptor = Aes128CbcDec::new_from_slices(key, iv)
        .map_err(|e| AppError::CryptoError(format!("初始化 AES-128 解密器失败: {e}")))?;
    let decrypted = decryptor
        .decrypt_padded_mut::<Pkcs7>(&mut buf)
        .map_err(|_| {
            AppError::CryptoError("AES-128-CBC 解密失败（密钥/IV 不匹配或填充错误）".into())
        })?;
    Ok(decrypted.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    use cipher::BlockEncryptMut;

    type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;

    #[test]
    fn test_aes128_roundtrip_and_iv_derivation() {
        let key = b"0123456789abcdef";
        let key_info = KeyInfo {
            method: "AES-128".into(),
            uri: Some("https://example.com/key".into()),
            iv: None,
            keyformat: None,
        };
        let iv = derive_iv(&key_info, 42);
        assert_eq!(iv, 42u128.to_be_bytes());

        let plaintext = b"hello hls encrypted segment payload!!";
        let mut buf = vec![0u8; plaintext.len() + 16];
        buf[..plaintext.len()].copy_from_slice(plaintext);
        let encrypted = Aes128CbcEnc::new_from_slices(key, &iv)
            .unwrap()
            .encrypt_padded_mut::<Pkcs7>(&mut buf, plaintext.len())
            .unwrap()
            .to_vec();

        let decrypted = decrypt_aes128_cbc(&encrypted, key, &iv).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn test_decode_data_uri() {
        let key = b"abcdef0123456789";
        let b64 = STANDARD.encode(key);
        let uri = format!("data:application/octet-stream;base64,{b64}");
        assert_eq!(decode_data_uri(&uri).unwrap(), key);

        let pct = "data:text/plain,A%20B";
        assert_eq!(decode_data_uri(pct).unwrap(), b"A B");
    }
}
