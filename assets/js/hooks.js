import * as Y from 'yjs'
import { Socket } from 'phoenix'
import { PhoenixChannelProvider } from './y-phoenix-channel'
import plantumlEncoder from 'plantuml-encoder'

// PlantUML Editor Hook with Yjs integration
export const PlantUMLEditor = {
  mounted() {
    const docId = this.el.dataset.docId
    const clientId = Math.random().toString(36).substring(7)
    const username = `User${Math.floor(Math.random() * 1000)}`

    // Create Yjs document
    this.ydoc = new Y.Doc()
    this.ytext = this.ydoc.getText('plantuml')

    // Connect to Phoenix Channel using y-phoenix-channel provider
    this.socket = new Socket('/socket', {})
    this.socket.connect()

    // Create Phoenix Channel Provider for Yjs
    this.provider = new PhoenixChannelProvider(
      this.socket,
      `document:${docId}`,
      this.ydoc,
      {
        params: {
          client_id: clientId,
          username: username
        }
      }
    )

    // Store channel reference for cursor updates
    this.channel = this.provider.channel

    this.provider.on('status', (event) => {
      console.log('Connection status:', event.status)
      
      // Request presence state when connected
      if (event.status === 'connected') {
        setTimeout(() => {
          if (this.channel && this.channel.state === 'joined') {
            this.channel.push('request_presence', {})
          }
        }, 100)
      }
    })

    this.provider.on('synced', (synced) => {
      console.log('Synced:', synced)
    })

    // Set local awareness state (for collaborative cursors)
    const userColor = this.getRandomColor()
    this.provider.awareness.setLocalStateField('user', {
      name: username,
      color: userColor
    })

    // Set up presence listeners before joining
    if (this.channel) {
      this.channel.on('presence_state', (state) => {
        console.log('Received presence_state:', state)
        this.updatePresence(state)
      })

      this.channel.on('presence_diff', (diff) => {
        console.log('Received presence_diff:', diff)
        this.updatePresenceDiff(diff)
      })
    }

    // Track cursor position via Yjs awareness (not Phoenix Presence)
    this.cursorUpdateTimer = null
    
    const throttledCursorUpdate = () => {
      if (this.cursorUpdateTimer) {
        clearTimeout(this.cursorUpdateTimer)
      }
      this.cursorUpdateTimer = setTimeout(() => {
        this.updateAwarenessCursor()
      }, 200) // Update cursor every 200ms via Yjs awareness
    }

    this.el.addEventListener('click', throttledCursorUpdate)
    this.el.addEventListener('keyup', throttledCursorUpdate)

    // Listen for awareness changes from other users
    this.provider.awareness.on('change', () => {
      this.broadcastAwarenessState()
    })

    // Bind Yjs text to textarea
    this.ytext.observe(() => {
      this.updateEditor()
    })

    // Handle textarea input
    this.el.addEventListener('input', (e) => {
      const value = e.target.value
      const currentValue = this.ytext.toString()

      if (value !== currentValue) {
        this.ydoc.transact(() => {
          this.ytext.delete(0, this.ytext.length)
          this.ytext.insert(0, value)
        })

        // Trigger preview update
        this.triggerPreviewUpdate(value)
      }
    })

    // Initial render
    this.updateEditor()
  },

  updateEditor() {
    const value = this.ytext.toString()
    if (this.el.value !== value) {
      const start = this.el.selectionStart
      const end = this.el.selectionEnd
      this.el.value = value
      this.el.setSelectionRange(start, end)

      // Trigger preview update
      this.triggerPreviewUpdate(value)
    }
  },

  triggerPreviewUpdate(value) {
    // Dispatch custom event for preview hook
    window.dispatchEvent(new CustomEvent('plantuml:update', {
      detail: { content: value }
    }))
  },

  updateAwarenessCursor() {
    if (!this.provider || !this.provider.awareness) {
      return
    }

    const cursor = {
      line: this.getLineNumber(),
      column: this.getColumnNumber(),
      position: this.el.selectionStart
    }

    // Update cursor in Yjs awareness (this will sync automatically)
    this.provider.awareness.setLocalStateField('cursor', cursor)
  },

  broadcastAwarenessState() {
    // Get all awareness states and broadcast as presence info
    const states = this.provider.awareness.getStates()
    const users = {}
    
    states.forEach((state, clientId) => {
      if (state.user) {
        users[clientId] = {
          username: state.user.name,
          color: state.user.color,
          cursor: state.cursor || null
        }
      }
    })

    // Dispatch event with awareness-based presence
    window.dispatchEvent(new CustomEvent('awareness:update', {
      detail: { users }
    }))
  },

  getLineNumber() {
    const text = this.el.value.substring(0, this.el.selectionStart)
    return text.split('\n').length
  },

  getColumnNumber() {
    const text = this.el.value.substring(0, this.el.selectionStart)
    const lastNewline = text.lastIndexOf('\n')
    return lastNewline === -1 ? text.length : text.length - lastNewline - 1
  },

  updatePresence(state) {
    console.log('PlantUMLEditor updatePresence called with:', state)
    // Dispatch event with presence state - don't overwrite, just set initial
    window.dispatchEvent(new CustomEvent('presence:update', {
      detail: { users: state, merge: true }
    }))
  },

  updatePresenceDiff(diff) {
    console.log('PlantUMLEditor updatePresenceDiff called with:', diff)
    // Handle joins and leaves
    window.dispatchEvent(new CustomEvent('presence:diff', {
      detail: diff
    }))
  },

  getRandomColor() {
    const colors = [
      '#30bced', '#6eeb83', '#ffbc42', '#ecd444', 
      '#ee6352', '#9ac2c9', '#8acb88', '#1be7ff'
    ]
    return colors[Math.floor(Math.random() * colors.length)]
  },

  destroyed() {
    if (this.provider) {
      this.provider.destroy()
    }
    if (this.ydoc) {
      this.ydoc.destroy()
    }
  }
}

// PlantUML Preview Hook
export const PlantUMLPreview = {
  mounted() {
    this.renderPreview = this.renderPreview.bind(this)

    // Listen for content updates
    window.addEventListener('plantuml:update', this.renderPreview)

    // Initial render with default content
    this.renderDefault()
  },

  renderDefault() {
    const defaultContent = '@startuml\nAlice -> Bob: Hello\n@enduml'
    this.render(defaultContent)
  },

  renderPreview(event) {
    const content = event.detail.content
    this.render(content)
  },

  render(content) {
    if (!content || content.trim() === '') {
      this.el.innerHTML = '<p class="text-gray-400 text-center">Start typing PlantUML code...</p>'
      return
    }

    try {
      // Encode PlantUML content
      const encoded = plantumlEncoder.encode(content)

      // Use PlantUML server to render
      const url = `https://www.plantuml.com/plantuml/svg/${encoded}`

      // Display loading state
      this.el.innerHTML = '<p class="text-gray-400 text-center">Rendering diagram...</p>'

      // Fetch and display the SVG
      fetch(url)
        .then(response => {
          if (!response.ok) {
            throw new Error('Failed to render diagram')
          }
          return response.text()
        })
        .then(svg => {
          this.el.innerHTML = svg
        })
        .catch(error => {
          console.error('PlantUML render error:', error)
          this.el.innerHTML = `<p class="text-red-500 text-center">Error rendering diagram: ${error.message}</p>`
        })
    } catch (error) {
      console.error('PlantUML encoding error:', error)
      this.el.innerHTML = `<p class="text-red-500 text-center">Error: ${error.message}</p>`
    }
  },

  destroyed() {
    window.removeEventListener('plantuml:update', this.renderPreview)
  }
}

// Presence Indicator Hook
export const PresenceIndicator = {
  mounted() {
    this.users = {}
    this.awarenessData = {}
    this.boundUpdate = this.handlePresenceUpdate.bind(this)
    this.boundDiff = this.handlePresenceDiff.bind(this)
    this.boundAwareness = this.handleAwarenessUpdate.bind(this)

    window.addEventListener('presence:update', this.boundUpdate)
    window.addEventListener('presence:diff', this.boundDiff)
    window.addEventListener('awareness:update', this.boundAwareness)
    
    // Initial render
    this.render()
  },

  handleAwarenessUpdate(event) {
    console.log('PresenceIndicator received awareness update:', event.detail.users)
    this.awarenessData = event.detail.users || {}
    this.render()
  },

  handlePresenceUpdate(event) {
    console.log('PresenceIndicator received update:', event.detail.users)
    const { users, merge } = event.detail
    
    if (merge) {
      // Merge new users with existing ones
      this.users = { ...this.users, ...(users || {}) }
    } else {
      // Replace all users
      this.users = users || {}
    }
    
    this.render()
  },

  handlePresenceDiff(event) {
    console.log('PresenceIndicator received diff:', event.detail)
    console.log('Current users before diff:', Object.keys(this.users))
    const { joins, leaves } = event.detail

    // Remove left users first
    if (leaves) {
      Object.keys(leaves).forEach(clientId => {
        console.log('User left:', clientId)
        delete this.users[clientId]
      })
    }

    // Add new users
    if (joins) {
      Object.keys(joins).forEach(clientId => {
        console.log('User joined:', clientId, joins[clientId])
        this.users[clientId] = joins[clientId]
      })
    }

    console.log('Current users after diff:', Object.keys(this.users))
    this.render()
  },

  render() {
    // Merge presence (online status) with awareness (cursor data)
    const onlineUsers = Object.keys(this.users)
    const userCount = onlineUsers.length
    
    console.log('Rendering presence indicator with', userCount, 'users')
    console.log('Awareness data:', this.awarenessData)
    
    if (userCount === 0) {
      this.el.innerHTML = `
        <div class="flex items-center gap-2">
          <span class="text-sm text-gray-400">No users online</span>
        </div>
      `
      return
    }

    const userList = Object.entries(this.users).map(([clientId, user]) => {
      const meta = user.metas && user.metas[0] ? user.metas[0] : user
      const username = meta.username || 'Anonymous'
      
      // Get cursor from awareness data
      const awarenessUser = Object.values(this.awarenessData).find(u => u.username === username)
      const cursor = awarenessUser?.cursor
      const color = awarenessUser?.color || '#6eeb83'
      
      const cursorInfo = cursor 
        ? `Line ${cursor.line}, Col ${cursor.column}`
        : 'Viewing'

      return `
        <div class="flex items-center gap-2 px-3 py-2 bg-gray-700 rounded" title="${cursorInfo}">
          <div class="w-2 h-2 rounded-full" style="background-color: ${color}"></div>
          <span class="text-sm">${username}</span>
        </div>
      `
    }).join('')

    this.el.innerHTML = `
      <div class="flex items-center gap-2">
        <span class="text-sm font-semibold">${userCount} online</span>
        ${userList}
      </div>
    `
  },

  destroyed() {
    window.removeEventListener('presence:update', this.boundUpdate)
    window.removeEventListener('presence:diff', this.boundDiff)
    window.removeEventListener('awareness:update', this.boundAwareness)
  }
}

// Export all hooks
export default {
  PlantUMLEditor,
  PlantUMLPreview,
  PresenceIndicator
}
