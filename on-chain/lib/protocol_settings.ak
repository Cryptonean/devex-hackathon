/// A settings value that is not `FurrowSettings`: one Bool where Furrow expects
/// its parameters. Only a Furrow test uses it, to check that a Settings UTxO
/// holding another protocol's value is refused.
pub type ProtocolSettings {
  pause_protocol: Bool,
}
