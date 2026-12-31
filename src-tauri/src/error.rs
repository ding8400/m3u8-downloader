use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    InvalidInput(String),
    #[error("请求头错误: {0}")]
    HeaderError(String),
    #[error("播放列表解析错误: {0}")]
    ParseError(String),
    #[error("网络请求错误: {0}")]
    HttpError(String),
    #[error("解密错误: {0}")]
    CryptoError(String),
    #[error("文件读写错误: {0}")]
    IoError(String),
    #[error("FFmpeg 错误: {0}")]
    FfmpegError(String),
    #[error("下载已取消")]
    Cancelled,
    #[error("未找到任务: {0}")]
    TaskNotFound(String),
    #[error("{0}")]
    Other(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        AppError::IoError(err.to_string())
    }
}

impl From<reqwest::Error> for AppError {
    fn from(err: reqwest::Error) -> Self {
        AppError::HttpError(err.to_string())
    }
}
