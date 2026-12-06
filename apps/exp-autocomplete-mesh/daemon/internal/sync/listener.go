package syncmesh

import (
	"context"
	"net"
)

// ListenerProvider abstracts the underlying transport listener so the daemon
// defaults to local TCP/loopback for zero-config MLP and can plug in Tailscale
// tsnet without changing any P2P sync logic.
//
// Tailscale tsnet integration hook:
//
//	type TsnetListenerProvider struct {
//	    Server *tsnet.Server // from tailscale.com/tsnet (Hostname: "autocomplete-mesh", Tags: []string{"tag:autocomplete-mesh"})
//	}
//	func (p *TsnetListenerProvider) Listen(ctx context.Context, addr string) (net.Listener, error) {
//	    return p.Server.Listen("tcp", addr)
//	}
type ListenerProvider interface {
	Listen(ctx context.Context, addr string) (net.Listener, error)
}

// TCPLoopbackListenerProvider binds a standard TCP listener (defaulting to 127.0.0.1).
type TCPLoopbackListenerProvider struct{}

// Listen creates a net.ListenConfig TCP listener on addr.
func (TCPLoopbackListenerProvider) Listen(ctx context.Context, addr string) (net.Listener, error) {
	if addr == "" {
		addr = "127.0.0.1:9098"
	}
	var lc net.ListenConfig
	return lc.Listen(ctx, "tcp", addr)
}
