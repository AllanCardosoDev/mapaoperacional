import React from 'react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary] Erro capturado na interface:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            background: '#090d16',
            color: '#f8fafc',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            fontFamily: 'Inter, system-ui, sans-serif',
            textAlign: 'center',
          }}
        >
          <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>
            Falha ao renderizar o Mapa Operacional
          </h2>
          <p style={{ fontSize: 13, color: '#94a3b8', marginBottom: 16 }}>
            {this.state.error?.message || 'Erro inesperado na aplicação.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '8px 18px',
              borderRadius: 8,
              border: '1px solid #38bdf8',
              background: '#0284c7',
              color: '#fff',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Recarregar Sistema
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
