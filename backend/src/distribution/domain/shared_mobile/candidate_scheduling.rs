#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CandidateReadiness {
    Ready,
    CapacityWait,
    Unavailable(&'static str),
}

impl CandidateReadiness {
    pub fn from_reason(reason: &'static str, other_execution: bool) -> Self {
        match reason {
            "passed" => Self::Ready,
            "device_busy" if other_execution => Self::CapacityWait,
            "device_busy" => Self::Unavailable("previous_execution_unclosed"),
            reason => Self::Unavailable(reason),
        }
    }

    pub fn reason(self) -> &'static str {
        match self {
            Self::Ready => "passed",
            Self::CapacityWait => "device_busy",
            Self::Unavailable(reason) => reason,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_another_execution_is_capacity_wait() {
        assert_eq!(
            CandidateReadiness::from_reason("device_busy", true),
            CandidateReadiness::CapacityWait
        );
        assert_eq!(
            CandidateReadiness::from_reason("device_busy", false),
            CandidateReadiness::Unavailable("previous_execution_unclosed")
        );
        for reason in ["device_offline", "credential_generation_changed"] {
            assert_eq!(
                CandidateReadiness::from_reason(reason, true),
                CandidateReadiness::Unavailable(reason)
            );
        }
        assert_eq!(
            CandidateReadiness::from_reason("passed", false),
            CandidateReadiness::Ready
        );
    }
}
